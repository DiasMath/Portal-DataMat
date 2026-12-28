"""Explicit, bounded transport of read-only MySQL schema metadata."""

from __future__ import annotations

import json
import re
from datetime import datetime
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, build_opener

from command_plan import TENANT_ID
from mysql_schema import (IDENTIFIER, MAX_BODY_BYTES, MAX_COLUMNS_PER_TABLE,
                          MAX_COLUMNS_TOTAL, MAX_SCHEMAS, MAX_TABLES, MYSQL_TYPES)
from observer import _NoRedirect


ENDPOINT_PATH = "/api/pipelines/agent/schema"
MAX_RESPONSE_BYTES = 16 * 1024
UTC_ISO = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z\Z")


class SchemaSendError(RuntimeError):
    """Safe failure: never includes response body, endpoint credentials or key."""


def validate_destination(endpoint: str, key: str, *, allow_local_http: bool = False) -> None:
    parsed = urlsplit(endpoint)
    local = allow_local_http and parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    if ((parsed.scheme != "https" and not local) or not parsed.hostname or parsed.username or parsed.password
            or parsed.path != ENDPOINT_PATH or parsed.query or parsed.fragment):
        raise ValueError("Schema endpoint must be exact HTTPS path or explicit loopback HTTP")
    if not isinstance(key, str) or not 32 <= len(key) <= 512 or any(ord(char) <= 32 or ord(char) == 127 for char in key):
        raise ValueError("Invalid dedicated schema key")


def payload_bytes(payload: dict) -> tuple[bytes, str, int, int]:
    """Fail closed on extra fields, values, comments, duplicates and size."""
    if not isinstance(payload, dict) or set(payload) != {"schemaVersion", "source", "tenantId", "capturedAt", "tables"}:
        raise ValueError("Invalid schema payload")
    tenant = payload.get("tenantId")
    captured_at = payload.get("capturedAt")
    if (type(payload.get("schemaVersion")) is not int or payload["schemaVersion"] != 1
            or payload.get("source") != "mysql_information_schema_readonly"
            or not isinstance(tenant, str) or not TENANT_ID.fullmatch(tenant)
            or not isinstance(captured_at, str) or not UTC_ISO.fullmatch(captured_at)):
        raise ValueError("Invalid schema header")
    try:
        datetime.fromisoformat(captured_at.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("Invalid schema timestamp") from exc
    tables = payload.get("tables")
    if not isinstance(tables, list) or not 1 <= len(tables) <= MAX_TABLES:
        raise ValueError("Schema table count exceeds limit")
    table_names = set()
    schema_names = set()
    column_count = 0
    for table in tables:
        if not isinstance(table, dict) or set(table) != {"schema", "name", "columns"}:
            raise ValueError("Invalid schema table")
        schema, name = table.get("schema"), table.get("name")
        if not isinstance(schema, str) or not IDENTIFIER.fullmatch(schema) or not isinstance(name, str) or not IDENTIFIER.fullmatch(name):
            raise ValueError("Invalid schema/table identifier")
        identity = (schema.lower(), name.lower())
        schema_names.add(schema.lower())
        if len(schema_names) > MAX_SCHEMAS:
            raise ValueError("Schema count exceeds limit")
        if identity in table_names:
            raise ValueError("Duplicate schema table")
        table_names.add(identity)
        columns = table.get("columns")
        if not isinstance(columns, list) or not 1 <= len(columns) <= MAX_COLUMNS_PER_TABLE:
            raise ValueError("Schema column count exceeds table limit")
        column_count += len(columns)
        if column_count > MAX_COLUMNS_TOTAL:
            raise ValueError("Schema total column count exceeds limit")
        column_names = set()
        for ordinal, column in enumerate(columns, 1):
            if not isinstance(column, dict) or set(column) != {"name", "type", "nullable", "ordinal"}:
                raise ValueError("Invalid schema column")
            column_name, data_type = column.get("name"), column.get("type")
            if (not isinstance(column_name, str) or not IDENTIFIER.fullmatch(column_name)
                    or not isinstance(data_type, str) or data_type.lower() not in MYSQL_TYPES
                    or type(column.get("nullable")) is not bool or type(column.get("ordinal")) is not int
                    or column["ordinal"] != ordinal or column_name.lower() in column_names):
                raise ValueError("Invalid schema column metadata")
            column_names.add(column_name.lower())
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(body) > MAX_BODY_BYTES:
        raise ValueError("Schema payload exceeds 128 KiB")
    return body, tenant, len(tables), column_count


def send_schema(payload: dict, endpoint: str, key: str, *, allow_local_http: bool = False) -> dict:
    validate_destination(endpoint, key, allow_local_http=allow_local_http)
    body, tenant, table_count, column_count = payload_bytes(payload)
    request = Request(endpoint + "?" + urlencode({"tenantId": tenant}), data=body,
                      headers={"Authorization": "Bearer " + key, "Content-Type": "application/json", "Accept": "application/json"},
                      method="POST")
    try:
        with build_opener(_NoRedirect).open(request, timeout=10) as response:
            if response.status != 200 or response.headers.get_content_type() != "application/json":
                raise SchemaSendError("Portal did not acknowledge schema")
            raw = response.read(MAX_RESPONSE_BYTES + 1)
    except SchemaSendError:
        raise
    except Exception:
        raise SchemaSendError("Schema transport failed") from None
    if len(raw) > MAX_RESPONSE_BYTES:
        raise SchemaSendError("Schema response exceeds size limit")
    try:
        answer = json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        raise SchemaSendError("Schema response is invalid") from None
    if (not isinstance(answer, dict) or set(answer) != {"tenantId", "receivedAt", "tableCount", "columnCount", "replay"}
            or answer.get("tenantId") != tenant
            or type(answer.get("tableCount")) is not int or answer["tableCount"] != table_count
            or type(answer.get("columnCount")) is not int or answer["columnCount"] != column_count
            or type(answer.get("replay")) is not bool or not isinstance(answer.get("receivedAt"), str)
            or not UTC_ISO.fullmatch(answer["receivedAt"])):
        raise SchemaSendError("Portal did not confirm expected schema")
    return {"accepted": True, "replay": answer["replay"], "tableCount": table_count, "columnCount": column_count}
