"""Bounded, read-only MySQL schema inspection for a named pipeline tenant.

The CLI never imports or executes _PY and never opens a connection without
--connect. It emits only table/column metadata; no row values or credentials.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Mapping, Sequence

from command_plan import TENANT_ID


IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,63}\Z")
MYSQL_TYPES = frozenset({
    "bigint", "binary", "bit", "blob", "char", "date", "datetime", "decimal", "double", "enum", "float", "geometry",
    "geometrycollection", "int", "integer", "json", "linestring", "longblob", "longtext", "mediumblob", "mediumint",
    "mediumtext", "multilinestring", "multipoint", "multipolygon", "numeric", "point", "polygon", "real", "set",
    "smallint", "text", "time", "timestamp", "tinyblob", "tinyint", "tinytext", "varbinary", "varchar", "year",
})
MAX_SCHEMAS = 20
MAX_TABLES = 200
MAX_COLUMNS_PER_TABLE = 200
MAX_COLUMNS_TOTAL = 3000
MAX_BODY_BYTES = 128 * 1024
MAX_INVENTORY_BYTES = 256 * 1024
FETCH_SIZE = 256
LOOPBACK = {"localhost", "127.0.0.1", "::1"}


def _identifier(value: object, label: str) -> str:
    if not isinstance(value, str) or not IDENTIFIER.fullmatch(value):
        raise ValueError(f"Invalid {label}")
    return value


def parse_allowlist(entries: Sequence[str]) -> tuple[tuple[str, str], ...]:
    """Require explicit schema.table pairs, with no wildcard or SQL interpolation."""
    if not entries or len(entries) > MAX_TABLES:
        raise ValueError("Explicit table allowlist must contain 1 to 200 entries")
    pairs: set[tuple[str, str]] = set()
    for entry in entries:
        if not isinstance(entry, str) or entry.count(".") != 1:
            raise ValueError("Each allowed table must be schema.table")
        schema, table = entry.split(".", 1)
        pairs.add((_identifier(schema, "schema"), _identifier(table, "table")))
    folded = {(schema.lower(), table.lower()) for schema, table in pairs}
    if len(folded) != len(pairs):
        raise ValueError("Case-insensitive duplicate table in allowlist")
    if len(pairs) > MAX_TABLES or len({schema for schema, _ in pairs}) > MAX_SCHEMAS:
        raise ValueError("Schema/table allowlist exceeds limits")
    return tuple(sorted(pairs))


def allowlist_from_inventory(path: Path, tenant: str, schema: str) -> tuple[tuple[str, str], ...]:
    """Read only the sanitized `jobs[].table` field from inventory.py output."""
    _identifier(schema, "schema")
    if not TENANT_ID.fullmatch(tenant):
        raise ValueError("Invalid tenant")
    if not path.is_absolute() or path.is_symlink() or not path.is_file():
        raise ValueError("Inventory must be an absolute, regular JSON file within size limit")
    try:
        with path.open("rb") as stream:
            raw = stream.read(MAX_INVENTORY_BYTES + 1)
        if len(raw) > MAX_INVENTORY_BYTES:
            raise ValueError("Inventory exceeds size limit")
        inventory = json.loads(raw.decode("utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise ValueError("Invalid inventory JSON") from exc
    if not isinstance(inventory, dict) or inventory.get("schemaVersion") != 1 or inventory.get("tenantId") != tenant:
        raise ValueError("Inventory version or tenant does not match")
    jobs = inventory.get("jobs")
    if not isinstance(jobs, list) or not 1 <= len(jobs) <= MAX_TABLES:
        raise ValueError("Inventory jobs exceed limits or are missing")
    tables = []
    for job in jobs:
        if not isinstance(job, dict) or job.get("available") is not True:
            raise ValueError("Inventory contains an unavailable job; review tables manually")
        tables.append(f"{schema}.{_identifier(job.get('table'), 'inventory table')}")
    return parse_allowlist(tables)


def _connection_options(config: Mapping[str, str], cursorclass: object | None) -> dict:
    host = config.get("host", "")
    port_text = config.get("port", "3306")
    user = config.get("user", "")
    password = config.get("password", "")
    if not isinstance(host, str) or not re.fullmatch(r"[A-Za-z0-9.:-]{1,255}", host):
        raise ValueError("Invalid read-only MySQL host")
    if not isinstance(port_text, str) or not port_text.isdecimal() or not 1 <= int(port_text) <= 65535:
        raise ValueError("Invalid read-only MySQL port")
    if not isinstance(user, str) or not user or not isinstance(password, str) or not password:
        raise ValueError("Incomplete read-only MySQL credentials")
    options = dict(host=host, port=int(port_text), user=user, password=password,
                   database="information_schema", connect_timeout=5, read_timeout=10,
                   write_timeout=5, autocommit=False)
    if cursorclass is not None:
        options["cursorclass"] = cursorclass
    if host not in LOOPBACK:
        ssl_ca = config.get("ssl_ca")
        if not isinstance(ssl_ca, str) or not ssl_ca:
            raise ValueError("Remote MySQL requires a trusted TLS CA")
        options.update(ssl_ca=ssl_ca, ssl_verify_cert=True, ssl_verify_identity=True)
    return options


def read_schema(config: Mapping[str, str], tenant: str, allowed: Sequence[tuple[str, str]], *,
                connect: Callable | None = None, captured_at: str | None = None) -> dict:
    """Return schema-only payload after a bounded READ ONLY transaction."""
    if not isinstance(tenant, str) or not TENANT_ID.fullmatch(tenant):
        raise ValueError("Invalid tenant")
    if not allowed or len(allowed) > MAX_TABLES:
        raise ValueError("Allowed table count exceeds limits")
    normalized = parse_allowlist([f"{schema}.{table}" for schema, table in allowed])
    if connect is None:
        try:
            import pymysql
        except ImportError as exc:
            raise RuntimeError("PyMySQL==1.1.1 is required for explicit schema inspection") from exc
        connect = pymysql.connect
        cursorclass = pymysql.cursors.DictCursor
    else:
        cursorclass = None
    options = _connection_options(config, cursorclass)
    placeholders = ",".join("(%s,%s)" for _ in normalized)
    sql = ("SELECT c.TABLE_SCHEMA AS schema_name, c.TABLE_NAME AS table_name, "
           "c.COLUMN_NAME AS column_name, c.DATA_TYPE AS data_type, "
           "c.IS_NULLABLE AS nullable, c.ORDINAL_POSITION AS ordinal "
           "FROM information_schema.COLUMNS c "
           "JOIN information_schema.TABLES t ON t.TABLE_SCHEMA=c.TABLE_SCHEMA "
           "AND t.TABLE_NAME=c.TABLE_NAME "
           "WHERE t.TABLE_TYPE='BASE TABLE' AND (c.TABLE_SCHEMA,c.TABLE_NAME) IN ("
           f"{placeholders}) ORDER BY c.TABLE_SCHEMA,c.TABLE_NAME,c.ORDINAL_POSITION LIMIT %s")
    params: tuple = tuple(value for pair in normalized for value in pair) + (MAX_COLUMNS_TOTAL + 1,)
    connection = connect(**options)
    rows = []
    try:
        cursor = connection.cursor()
        try:
            cursor.execute("SET SESSION TRANSACTION READ ONLY")
            cursor.execute("START TRANSACTION READ ONLY")
            cursor.execute(sql, params)
            while True:
                batch = cursor.fetchmany(FETCH_SIZE)
                if not batch:
                    break
                rows.extend(batch)
                if len(rows) > MAX_COLUMNS_TOTAL:
                    raise ValueError("Schema column count exceeds limit")
        finally:
            try:
                cursor.close()
            finally:
                connection.rollback()
    finally:
        connection.close()
    allowed_set = set(normalized)
    tables: dict[tuple[str, str], list[dict]] = {pair: [] for pair in normalized}
    positions: dict[tuple[str, str], set[int]] = {pair: set() for pair in normalized}
    names: dict[tuple[str, str], set[str]] = {pair: set() for pair in normalized}
    for row in rows:
        if not isinstance(row, Mapping):
            raise ValueError("Unexpected information_schema row")
        pair = (_identifier(row.get("schema_name"), "schema"), _identifier(row.get("table_name"), "table"))
        if pair not in allowed_set:
            raise ValueError("information_schema returned a table outside allowlist")
        name = _identifier(row.get("column_name"), "column")
        data_type = row.get("data_type")
        nullable = row.get("nullable")
        ordinal = row.get("ordinal")
        if not isinstance(data_type, str) or data_type.lower() not in MYSQL_TYPES or nullable not in {"YES", "NO"}:
            raise ValueError("Unexpected information_schema column metadata")
        if not isinstance(ordinal, int) or isinstance(ordinal, bool) or not 1 <= ordinal <= MAX_COLUMNS_PER_TABLE:
            raise ValueError("Column ordinal exceeds limit")
        if name.lower() in names[pair] or ordinal in positions[pair]:
            raise ValueError("Duplicate column name or ordinal")
        names[pair].add(name.lower())
        positions[pair].add(ordinal)
        tables[pair].append({"name": name, "type": data_type.lower(), "nullable": nullable == "YES", "ordinal": ordinal})
    if any(not columns for columns in tables.values()):
        raise ValueError("An allowed base table was not visible in information_schema")
    if any(sorted(positions[pair]) != list(range(1, len(tables[pair]) + 1)) for pair in normalized):
        raise ValueError("Column ordinals must be consecutive from 1")
    payload = {"schemaVersion": 1, "source": "mysql_information_schema_readonly", "tenantId": tenant,
               "capturedAt": captured_at or datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
               "tables": [{"schema": schema, "name": table, "columns": sorted(tables[(schema, table)], key=lambda item: item["ordinal"])}
                          for schema, table in normalized]}
    if len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) > MAX_BODY_BYTES:
        raise ValueError("Schema payload exceeds 128 KiB; inspect fewer tables")
    return payload


def main() -> int:
    cli = argparse.ArgumentParser(description="Read bounded MySQL table metadata; no row values or _PY execution")
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--allow", action="append", default=[], metavar="SCHEMA.TABLE", help="Explicit allowed base table (repeatable)")
    cli.add_argument("--inventory", type=Path, help="Sanitized inventory.py JSON used only to derive jobs[].table")
    cli.add_argument("--inventory-schema", help="Required explicit schema when using --inventory")
    cli.add_argument("--connect", action="store_true", help="Required opt-in to open the read-only MySQL connection")
    cli.add_argument("--send", action="store_true", help="Explicitly send the sanitized schema to the Portal")
    cli.add_argument("--endpoint", help="Exact Portal schema endpoint; required with --send")
    cli.add_argument("--allow-local-http", action="store_true", help="Allow HTTP only for explicit loopback tests")
    args = cli.parse_args()
    if not args.connect:
        cli.error("--connect is required; no connection is opened by default")
    if args.inventory and not args.inventory_schema:
        cli.error("--inventory-schema is required with --inventory")
    if args.inventory_schema and not args.inventory:
        cli.error("--inventory-schema requires --inventory")
    if args.send != bool(args.endpoint) or (args.allow_local_http and not args.send):
        cli.error("--send and --endpoint must be used together; local HTTP requires --send")
    try:
        sender = None
        schema_key = ""
        if args.send:
            from schema_sender import send_schema, validate_destination
            schema_key = os.environ.get("PIPELINE_SCHEMA_AGENT_KEY", "")
            validate_destination(args.endpoint, schema_key, allow_local_http=args.allow_local_http)
            sender = send_schema
        entries = list(args.allow)
        if args.inventory:
            entries.extend(f"{schema}.{table}" for schema, table in allowlist_from_inventory(
                args.inventory, args.tenant, args.inventory_schema))
        allowed = parse_allowlist(entries)
        config = {key: os.environ.get(f"PIPELINE_RO_MYSQL_{key.upper()}", "") for key in ("host", "user", "password", "ssl_ca")}
        config["port"] = os.environ.get("PIPELINE_RO_MYSQL_PORT", "3306")
        payload = read_schema(config, args.tenant, allowed)
        result = sender(payload, args.endpoint, schema_key, allow_local_http=args.allow_local_http) if sender else payload
        print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
        return 0
    except Exception:
        print("Schema inspection failed; review the allowlist and read-only MySQL configuration.", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
