"""Observe sanitized log snapshots and confirm runs with SELECT-only MySQL evidence.

This process never runs the ETL or reads _PY configuration. Files stay outside
_PY and sending is explicitly enabled for a single tenant and endpoint.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
from pathlib import Path
from typing import Callable, Mapping

from mysql_reconcile import reconcile_mysql
from reconcile import _write_atomic
from reconciliation_sender import send_reconciliation


MAX_SNAPSHOT_BYTES = 512 * 1024
MAX_STATE_BYTES = 2048


def _local_file(path: Path, *, existing: bool) -> Path:
    if not path.is_absolute() or path.is_symlink():
        raise ValueError("Expected an absolute, non-symlink local file")
    resolved = path.resolve()
    if any(part.lower() == "_py" for part in resolved.parts):
        raise ValueError("Watcher files must remain outside _PY")
    if existing and not resolved.is_file():
        raise ValueError("Watcher input is not a regular file")
    return resolved


def _read_json(path: Path, limit: int) -> dict:
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("Watcher input exceeds size limit")
    value = json.loads(raw.decode("utf-8"))
    if not isinstance(value, dict):
        raise ValueError("Watcher input must be an object")
    return value


def poll_once(snapshot_path: Path, state_path: Path, output_path: Path, tenant: str,
              config: Mapping[str, str], time_zone: str, *, send: bool,
              endpoint: str = "", key: str = "", allow_local_http: bool = False,
              reconcile: Callable = reconcile_mysql, sender: Callable = send_reconciliation) -> str:
    snapshot_path = _local_file(snapshot_path, existing=True)
    state_path = _local_file(state_path, existing=False)
    output_path = _local_file(output_path, existing=False)
    if len({snapshot_path, state_path, output_path}) != 3:
        raise ValueError("Watcher paths must be different")
    if send and (not endpoint or len(key) < 32 or "\r" in key or "\n" in key):
        raise ValueError("Reconciliation send is not configured")
    snapshot = _read_json(snapshot_path, MAX_SNAPSHOT_BYTES)
    if snapshot.get("schemaVersion") != 1 or snapshot.get("tenantId") != tenant or not isinstance(snapshot.get("runs"), list):
        raise ValueError("Snapshot tenant or version mismatch")
    if not snapshot["runs"]:
        return "no_run"
    state = _read_json(state_path, MAX_STATE_BYTES) if state_path.exists() else None
    if state is not None and (state.get("schemaVersion") != 1 or state.get("tenantId") != tenant
                              or not isinstance(state.get("resultHash"), str)):
        raise ValueError("Watcher state mismatch")
    result = reconcile(snapshot, config, time_zone=time_zone)
    if result.get("tenantId") != tenant or result.get("source") != "execution_logger_readonly":
        raise ValueError("Reconciliation source mismatch")
    encoded = json.dumps(result, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    digest = hashlib.sha256(encoded).hexdigest()
    _write_atomic(output_path, result)
    if result.get("match") != "matched":
        return "unknown"
    if not send:
        return "matched_local"
    if state is not None and state["resultHash"] == digest:
        return "unchanged"
    answer = sender(result, endpoint, key, allow_local_http=allow_local_http)
    if answer.get("accepted") is not True:
        raise ValueError("Portal did not accept reconciliation")
    _write_atomic(state_path, {"schemaVersion": 1, "tenantId": tenant, "resultHash": digest,
                               "runStartedAt": result.get("runStartedAt")})
    return "sent"


def main() -> int:
    cli = argparse.ArgumentParser(description="Read-only MySQL reconciliation watcher; never executes _PY")
    cli.add_argument("--connect", action="store_true", help="Required before opening MySQL")
    cli.add_argument("--snapshot", required=True, type=Path)
    cli.add_argument("--state", required=True, type=Path)
    cli.add_argument("--out", required=True, type=Path)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--time-zone", required=True)
    cli.add_argument("--send", action="store_true")
    cli.add_argument("--endpoint")
    cli.add_argument("--allow-local-http", action="store_true")
    cli.add_argument("--watch", action="store_true", help="Poll continuously; default is one pass")
    cli.add_argument("--interval", type=int, default=60)
    args = cli.parse_args()
    if not args.connect:
        cli.error("--connect is required")
    if args.send != bool(args.endpoint) or (args.allow_local_http and not args.send):
        cli.error("--send and --endpoint must be provided together")
    if not 30 <= args.interval <= 3600:
        cli.error("--interval must be 30..3600 seconds")
    config = {name: os.environ.get("PIPELINE_RO_MYSQL_" + name.upper(), "")
              for name in ("host", "port", "database", "user", "password", "ssl_ca")}
    key = os.environ.get("PIPELINE_RECONCILE_AGENT_KEY", "")
    while True:
        try:
            outcome = poll_once(args.snapshot, args.state, args.out, args.tenant, config, args.time_zone,
                                send=args.send, endpoint=args.endpoint or "", key=key,
                                allow_local_http=args.allow_local_http)
            if outcome not in {"unchanged", "no_run"}:
                print(f"Read-only reconciliation: {outcome}", flush=True)
        except Exception:
            # Driver/transport errors may include secrets or connection details.
            print("Read-only reconciliation failed; inspect local configuration.", file=sys.stderr, flush=True)
            if not args.watch:
                return 2
        if not args.watch:
            return 0
        time.sleep(args.interval)


if __name__ == "__main__":
    raise SystemExit(main())
