"""Local, opt-in metadata reader for one allowlisted MySQL source table.

It consumes a sanitized Portal source draft from stdin. It never executes a
tenant module, a user SQL query, or an ETL. Credentials come only from a
dedicated read-only environment, never from _PY or the draft.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import re
import sys
from pathlib import Path
from typing import Callable, Mapping

from mysql_schema import IDENTIFIER, read_schema


TENANT = re.compile(r"[A-Za-z0-9_-]{1,64}\Z")
NAME = re.compile(r"[\w .-]{1,100}\Z", re.UNICODE)
MAX_INPUT_BYTES = 4096
MAX_ALLOWLIST_BYTES = 16384


def _source_draft(value: object) -> tuple[str, str, str, str, str]:
    if not isinstance(value, dict) or set(value) != {"tenantId", "kind", "name", "config"}:
        raise ValueError("Invalid source draft")
    tenant, name, config = value.get("tenantId"), value.get("name"), value.get("config")
    if (not isinstance(tenant, str) or not TENANT.fullmatch(tenant)
            or value.get("kind") != "source" or not isinstance(name, str) or not NAME.fullmatch(name)
            or not isinstance(config, dict) or config.get("type") != "database"
            or set(config) - {"type", "connectionRef", "objectRef", "queryRef"}):
        raise ValueError("Invalid database source")
    if "queryRef" in config:
        raise ValueError("SQL query sources require a separate reviewed contract")
    connection, table = config.get("connectionRef"), config.get("objectRef")
    if (not isinstance(connection, str) or not NAME.fullmatch(connection)
            or not isinstance(table, str) or table.count(".") != 1):
        raise ValueError("Invalid connection or table reference")
    schema, table_name = table.split(".")
    if not IDENTIFIER.fullmatch(schema) or not IDENTIFIER.fullmatch(table_name):
        raise ValueError("Invalid source table")
    return tenant, name, connection, schema, table_name


def parse_allowlist(raw: str) -> dict[tuple[str, str], tuple[str, str, str]]:
    """Explicit tenant/source -> connection + schema.table, with no wildcards."""
    if not isinstance(raw, str) or len(raw.encode("utf-8")) > MAX_ALLOWLIST_BYTES:
        raise ValueError("Invalid source allowlist")
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError("Invalid source allowlist") from exc
    if not isinstance(parsed, dict) or not 1 <= len(parsed) <= 50:
        raise ValueError("Invalid source allowlist")
    result: dict[tuple[str, str], tuple[str, str, str]] = {}
    for tenant, sources in parsed.items():
        if not isinstance(tenant, str) or not TENANT.fullmatch(tenant) or not isinstance(sources, dict) or not 1 <= len(sources) <= 50:
            raise ValueError("Invalid source allowlist")
        for name, target in sources.items():
            if not isinstance(name, str) or not NAME.fullmatch(name) or not isinstance(target, dict) or set(target) != {"connectionRef", "table"}:
                raise ValueError("Invalid source allowlist")
            ref, table = target.get("connectionRef"), target.get("table")
            if not isinstance(ref, str) or not NAME.fullmatch(ref) or not isinstance(table, str) or table.count(".") != 1:
                raise ValueError("Invalid source allowlist")
            schema, table_name = table.split(".")
            if not IDENTIFIER.fullmatch(schema) or not IDENTIFIER.fullmatch(table_name):
                raise ValueError("Invalid source allowlist")
            result[(tenant, name)] = (ref, schema, table_name)
    return result


def read_source_metadata(draft: object, allowlist: Mapping[tuple[str, str], tuple[str, str, str]],
                         config: Mapping[str, str], *, connect: Callable | None = None,
                         captured_at: str | None = None) -> dict:
    tenant, name, connection, schema, table = _source_draft(draft)
    if allowlist.get((tenant, name)) != (connection, schema, table):
        raise ValueError("Source is outside explicit allowlist")
    snapshot = read_schema(config, tenant, [(schema, table)], connect=connect, captured_at=captured_at)
    metadata = snapshot["tables"][0]
    return {
        "schemaVersion": 1, "tenantId": tenant, "sourceName": name,
        "connectionRef": connection, "sourceType": "database", "evidence": "sql_table_metadata",
        "capturedAt": snapshot["capturedAt"], "complete": False,
        "table": {"schema": schema, "name": table}, "columns": metadata["columns"],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Read one allowlisted SQL source table's column metadata")
    parser.add_argument("--connect", action="store_true", help="Explicitly opt in to read-only MySQL metadata connection")
    args = parser.parse_args()
    if not args.connect:
        parser.error("--connect is required; no connection opens by default")
    # This worker intentionally has no --query, --table, --url or credential flags.
    with open(os.devnull, "w", encoding="utf-8") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        try:
            body = sys.stdin.buffer.read(MAX_INPUT_BYTES + 1)
            if len(body) > MAX_INPUT_BYTES:
                raise ValueError("Input exceeds limit")
            draft = json.loads(body)
            allowlist = parse_allowlist(os.environ.get("PIPELINE_SQL_SOURCE_ALLOWLIST", ""))
            config = {
                "host": os.environ.get("PIPELINE_SQL_SOURCE_RO_HOST", ""),
                "port": os.environ.get("PIPELINE_SQL_SOURCE_RO_PORT", "3306"),
                "user": os.environ.get("PIPELINE_SQL_SOURCE_RO_USER", ""),
                "password": os.environ.get("PIPELINE_SQL_SOURCE_RO_PASSWORD", ""),
                "ssl_ca": os.environ.get("PIPELINE_SQL_SOURCE_RO_SSL_CA", ""),
            }
            result = read_source_metadata(draft, allowlist, config)
        except Exception:
            result = {"status": "error", "errorCode": "SQL_METADATA_UNAVAILABLE"}
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
    return 0 if "status" not in result else 2


if __name__ == "__main__":
    raise SystemExit(main())
