"""Explicit, read-only MySQL source for ExecutionLogger reconciliation.

No connection is opened on import. Supply a SELECT-only database user and opt
in with --connect; this module never reads _PY configuration or raw messages.
"""

from __future__ import annotations

import argparse
import json
import os
import re
from datetime import timedelta, timezone
from pathlib import Path
from typing import Callable, Mapping
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from command_plan import TENANT_ID
from reconcile import MAX_CANDIDATES, WINDOW_SECONDS, _time, _unknown, _write_atomic, reconcile_snapshot
from reconciliation_sender import send_reconciliation


IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,63}\Z")
SELECT_SQL = """SELECT IdLogExecucao, IdCliente, DataInicio, DataFim,
    StatusExecucao, StatusGateway FROM `{database}`.`tbInfra_LogCargaExecucao`
    WHERE IdCliente=%s AND DataInicio BETWEEN %s AND %s
    ORDER BY DataInicio LIMIT %s"""


def _unambiguous_local(value: object, zone: ZoneInfo) -> bool:
    """A local wall time is safe only when it maps to exactly one UTC instant."""
    naive = _time(value)
    if naive is None:
        return False
    instants = set()
    for fold in (0, 1):
        utc = naive.replace(tzinfo=zone, fold=fold).astimezone(timezone.utc)
        if utc.astimezone(zone).replace(tzinfo=None) == naive:
            instants.add(utc)
    return len(instants) == 1


def read_mysql_rows(config: Mapping[str, str], tenant: str, started_at: str, *,
                    window_seconds: int = WINDOW_SECONDS, connect: Callable | None = None) -> list[dict]:
    """Fetch only bounded, matching rows; transaction is explicitly read-only."""
    if not TENANT_ID.fullmatch(tenant) or not 1 <= window_seconds <= 900:
        raise ValueError("Invalid tenant or reconciliation window")
    start = _time(started_at)
    if start is None:
        raise ValueError("Invalid naive-local run start")
    database = config.get("database", "")
    host = config.get("host", "")
    user = config.get("user", "")
    password = config.get("password", "")
    port_text = config.get("port", "3306")
    if not IDENTIFIER.fullmatch(database) or not host or not user or not password or not port_text.isdecimal():
        raise ValueError("Incomplete read-only MySQL configuration")
    port = int(port_text)
    if not 1 <= port <= 65535:
        raise ValueError("Invalid MySQL port")
    if connect is None:
        try:
            import pymysql
        except ImportError as exc:
            raise RuntimeError("PyMySQL is required for explicit MySQL reconciliation") from exc
        connect = pymysql.connect
        cursorclass = pymysql.cursors.DictCursor
    else:
        cursorclass = None  # fake drivers may ignore this option
    before = start - timedelta(seconds=window_seconds)
    after = start + timedelta(seconds=window_seconds)
    options = dict(host=host, port=port, user=user, password=password, database=database,
                   connect_timeout=5, read_timeout=10, write_timeout=5, autocommit=False)
    if cursorclass is not None:
        options["cursorclass"] = cursorclass
    if host not in {"localhost", "127.0.0.1", "::1"}:
        options["ssl_verify_cert"] = True
        options["ssl_verify_identity"] = True
        if config.get("ssl_ca"):
            options["ssl_ca"] = config["ssl_ca"]
    connection = connect(**options)
    try:
        cursor = connection.cursor()
        try:
            cursor.execute("SET SESSION TRANSACTION READ ONLY")
            cursor.execute("START TRANSACTION READ ONLY")
            cursor.execute(SELECT_SQL.format(database=database),
                           (tenant, before, after, MAX_CANDIDATES + 1))
            rows = cursor.fetchall()
        finally:
            try:
                cursor.close()
            finally:
                connection.rollback()
    finally:
        connection.close()
    if len(rows) > MAX_CANDIDATES:
        raise ValueError("Too many reconciliation candidates")
    columns = {"IdLogExecucao", "IdCliente", "DataInicio", "DataFim", "StatusExecucao", "StatusGateway"}
    if any(not isinstance(row, Mapping) or set(row) != columns for row in rows):
        raise ValueError("Unexpected read-only MySQL row shape")
    return [dict(row) for row in rows]


def reconcile_mysql(snapshot: Mapping, config: Mapping[str, str], *, time_zone: str,
                    connect: Callable | None = None, window_seconds: int = WINDOW_SECONDS) -> dict:
    """Return a sanitized result tagged for authenticated Portal ingestion."""
    try:
        zone = ZoneInfo(time_zone)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ValueError("An explicit IANA time zone is required") from exc
    tenant = snapshot.get("tenantId")
    runs = snapshot.get("runs")
    started_at = runs[-1].get("startedAt") if isinstance(runs, list) and runs and isinstance(runs[-1], Mapping) else None
    if not isinstance(tenant, str) or not isinstance(started_at, str):
        raise ValueError("Snapshot needs a tenant and run start")
    if not _unambiguous_local(started_at, zone):
        result = _unknown(tenant, started_at, "ambiguous_or_nonexistent_local_time", "execution_logger_readonly")
    else:
        rows = read_mysql_rows(config, tenant, started_at, window_seconds=window_seconds, connect=connect)
        result = reconcile_snapshot(snapshot, rows, window_seconds=window_seconds, source="execution_logger_readonly")
        if result["match"] == "matched":
            matched = next(row for row in rows if row["IdLogExecucao"] == result["executionId"])
            db_start = matched["DataInicio"]
            db_end = matched["DataFim"]
            if not _unambiguous_local(db_start, zone) or (db_end is not None and not _unambiguous_local(db_end, zone)):
                result = _unknown(tenant, started_at, "ambiguous_or_nonexistent_local_time", "execution_logger_readonly")
    result["timeZone"] = time_zone
    result["windowSeconds"] = window_seconds
    return result


def main() -> None:
    cli = argparse.ArgumentParser(description="Opt-in, SELECT-only ExecutionLogger reconciliation")
    cli.add_argument("--connect", action="store_true", help="Required before opening MySQL")
    cli.add_argument("--snapshot", required=True, type=Path)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--time-zone", required=True)
    cli.add_argument("--out", required=True, type=Path)
    cli.add_argument("--send", action="store_true", help="Explicitly send matched result to the Portal")
    cli.add_argument("--endpoint", help="Exact Portal reconciliation endpoint (required with --send)")
    cli.add_argument("--allow-local-http", action="store_true", help="Only loopback for local tests")
    args = cli.parse_args()
    if not args.connect:
        cli.error("--connect is required; no MySQL connection was opened")
    try:
        snapshot = json.loads(args.snapshot.read_text(encoding="utf-8"))
        if snapshot.get("tenantId") != args.tenant:
            raise ValueError("Snapshot tenant mismatch")
        config = {name: os.environ.get("PIPELINE_RO_MYSQL_" + name.upper(), "")
                  for name in ("host", "port", "database", "user", "password", "ssl_ca")}
        result = reconcile_mysql(snapshot, config, time_zone=args.time_zone)
        _write_atomic(args.out, result)
        if args.send:
            if not args.endpoint:
                raise ValueError("Reconciliation endpoint is required")
            send_reconciliation(result, args.endpoint, os.environ.get("PIPELINE_RECONCILE_AGENT_KEY", ""),
                                allow_local_http=args.allow_local_http)
    except Exception:
        # Driver errors can include connection details. Keep CLI output closed.
        cli.exit(2, "Read-only reconciliation failed; inspect local configuration without exposing secrets.\n")
    print(f"Reconciliation: {result['match']}; ETL {result['etl']['status']}; gateway {result['gateway']['status']}")


if __name__ == "__main__":
    main()
