"""Read-only reconciliation of a sanitized tenant log with ExecutionLogger rows.

The CLI accepts only an explicit SQLite fixture. A future local DB adapter may
pass rows into reconcile_snapshot; this module has no production DB settings.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import tempfile
import os
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from typing import Mapping, Sequence


WINDOW_SECONDS = 180
MAX_CANDIDATES = 20


def _time(value: object) -> datetime | None:
    if isinstance(value, datetime):
        return value if value.tzinfo is None else None
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value)
            return parsed if parsed.tzinfo is None else None
        except ValueError:
            return None
    return None


def _unknown(tenant: str, run_start: str | None, reason: str, source: str) -> dict:
    return {
        "schemaVersion": 1, "source": source, "tenantId": tenant, "runStartedAt": run_start,
        "match": "unknown", "reason": reason, "executionId": None,
        "etl": {"status": "unknown", "evidence": reason},
        "gateway": {"status": "unknown", "evidence": reason},
    }


def reconcile_snapshot(snapshot: Mapping, rows: Sequence[Mapping], *, window_seconds: int = WINDOW_SECONDS, source: str = "supplied_rows") -> dict:
    """Correlate by tenant and naive local start time; ambiguity fails closed."""
    tenant = snapshot.get("tenantId")
    if snapshot.get("schemaVersion") != 1 or not isinstance(tenant, str) or not tenant or not isinstance(snapshot.get("runs"), list):
        raise ValueError("Invalid sanitized snapshot")
    if not 1 <= window_seconds <= 900:
        raise ValueError("Invalid reconciliation window")
    runs = snapshot["runs"]
    run_start_raw = runs[-1].get("startedAt") if runs and isinstance(runs[-1], Mapping) else None
    run_start = _time(run_start_raw)
    if run_start is None:
        return _unknown(tenant, run_start_raw if isinstance(run_start_raw, str) else None, "log_run_has_no_valid_start", source)
    if any(isinstance(run, Mapping) and _time(run.get("startedAt")) == run_start for run in runs[:-1]):
        return _unknown(tenant, run_start_raw, "duplicate_log_run_start", source)
    matching: list[Mapping] = []
    for row in rows:
        if row.get("IdCliente") != tenant:
            continue
        db_start = _time(row.get("DataInicio"))
        if db_start is not None and abs((db_start - run_start).total_seconds()) <= window_seconds:
            matching.append(row)
    if len(matching) != 1:
        return _unknown(tenant, run_start_raw, "no_execution_row" if not matching else "ambiguous_execution_rows", source)
    row = matching[0]
    execution_id = row.get("IdLogExecucao")
    if type(execution_id) is not int or execution_id <= 0:
        return _unknown(tenant, run_start_raw, "invalid_execution_identity", source)
    db_start = _time(row.get("DataInicio"))
    db_end = _time(row.get("DataFim"))
    raw_etl = row.get("StatusExecucao")
    etl = {"OK": "success", "ERROR": "failed", "PARTIAL": "partial"}.get(raw_etl, "unknown")
    if etl != "unknown" and (db_end is None or db_start is None or db_end < db_start):
        etl = "unknown"
        etl_evidence = "terminal_status_without_valid_end"
    else:
        etl_evidence = "execution_logger" if etl != "unknown" else "execution_not_terminal"
    raw_gateway = row.get("StatusGateway")
    gateway = {
        "OK": "success", "FAILED": "failed", "ERROR": "failed", "API_ERROR": "failed",
        "NOT_CONFIGURED": "not_configured", "NOT_CHECKED": "unknown",
    }.get(raw_gateway, "unknown")
    gateway_evidence = "execution_logger" if gateway != "unknown" else "gateway_not_confirmed"
    return {
        "schemaVersion": 1, "source": source, "tenantId": tenant, "runStartedAt": run_start_raw,
        "match": "matched", "reason": None, "executionId": execution_id,
        "dbStartedAt": db_start.isoformat(timespec="seconds") if db_start else None,
        "dbFinishedAt": db_end.isoformat(timespec="seconds") if db_end else None,
        "etl": {"status": etl, "evidence": etl_evidence},
        "gateway": {"status": gateway, "evidence": gateway_evidence},
        "inconsistent": etl == "failed" and gateway == "success",
    }


def read_sqlite_fixture(path: Path, tenant: str, started_at: str, *, window_seconds: int = WINDOW_SECONDS) -> list[dict]:
    """Fixture-only adapter; URI read-only mode never creates a database."""
    start = _time(started_at)
    if start is None:
        raise ValueError("Invalid run start time")
    path = path.resolve(strict=True)
    before = (start - timedelta(seconds=window_seconds)).strftime("%Y-%m-%d %H:%M:%S")
    after = (start + timedelta(seconds=window_seconds)).strftime("%Y-%m-%d %H:%M:%S")
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        rows = db.execute("""SELECT IdLogExecucao, IdCliente, DataInicio, DataFim,
            StatusExecucao, StatusGateway FROM tbInfra_LogCargaExecucao
            WHERE IdCliente=? AND DataInicio BETWEEN ? AND ?
            ORDER BY DataInicio LIMIT ?""", (tenant, before, after, MAX_CANDIDATES + 1)).fetchall()
    return [dict(row) for row in rows]


def _write_atomic(path: Path, result: dict) -> None:
    path = path.resolve()
    if any(part.lower() == "_py" for part in path.parts):
        raise ValueError("Reconciliation output must stay outside _PY")
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile("w", dir=path.parent, prefix=".reconcile-", suffix=".tmp", encoding="utf-8", delete=False) as handle:
            json.dump(result, handle, ensure_ascii=False, separators=(",", ":"))
            temporary = handle.name
        os.replace(temporary, path)
    finally:
        if temporary and os.path.exists(temporary):
            os.unlink(temporary)


def reconcile_fixture(snapshot: Mapping, fixture_path: Path, output: Path) -> dict:
    """Opt-in fixture reconciliation with an explicit, non-production source tag."""
    runs = snapshot.get("runs")
    tenant = snapshot.get("tenantId")
    started_at = runs[-1].get("startedAt") if isinstance(runs, list) and runs and isinstance(runs[-1], Mapping) else None
    rows = read_sqlite_fixture(fixture_path, tenant, started_at) if isinstance(tenant, str) and isinstance(started_at, str) else []
    result = reconcile_snapshot(snapshot, rows, source="sqlite_fixture")
    _write_atomic(output, result)
    return result


def main() -> None:
    cli = argparse.ArgumentParser(description="Reconcile a sanitized snapshot against an explicit SQLite fixture")
    cli.add_argument("--snapshot", required=True, type=Path)
    cli.add_argument("--fixture-sqlite", required=True, type=Path)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--out", required=True, type=Path)
    args = cli.parse_args()
    snapshot = json.loads(args.snapshot.read_text(encoding="utf-8"))
    if snapshot.get("tenantId") != args.tenant:
        cli.error("Snapshot tenant mismatch")
    result = reconcile_fixture(snapshot, args.fixture_sqlite, args.out)
    print(f"Reconciliation: {result['match']}; ETL {result['etl']['status']}; gateway {result['gateway']['status']}")


if __name__ == "__main__":
    main()
