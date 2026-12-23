"""Read-only pipeline monitor with a durable, sanitized parser cursor.

The monitor never invokes the ETL. Its files must stay outside the _PY tree.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

from log_parser import JobState, LogResetError, RunState, TenantLogParser, read_incremental
from observer import send_snapshot, write_snapshot
from reconcile import reconcile_fixture


STATE_VERSION = 1
DEFAULT_STATE = Path(__file__).resolve().parent / "monitor_state.json"
DEFAULT_SNAPSHOT = Path(__file__).resolve().parent / "snapshot.json"
MAX_ARCHIVES = 8
MAX_REPLAY_BYTES = 128 * 1024 * 1024


def log_segments(path: Path) -> list[Path]:
    """Return numbered rotated files, oldest first, followed by active log."""
    archives: list[tuple[int, Path]] = []
    for candidate in path.parent.glob(path.name + ".*"):
        suffix = candidate.name[len(path.name) + 1:]
        if suffix.isdecimal():
            if not candidate.is_file() or candidate.is_symlink():
                raise ValueError("A numbered log segment is missing or is a symbolic link")
            archives.append((int(suffix), candidate))
    archives.sort(key=lambda item: item[0], reverse=True)
    indexes = {number for number, _ in archives}
    if archives and any(number not in indexes for number in range(1, min(max(indexes), MAX_ARCHIVES) + 1)):
        raise ValueError("Numbered log segments have a gap; manual reconciliation required")
    selected = [candidate for number, candidate in archives if number <= MAX_ARCHIVES] + [path]
    if any(not item.is_file() or item.is_symlink() for item in selected):
        raise ValueError("A log segment is missing or is a symbolic link")
    if sum(item.stat().st_size for item in selected) > MAX_REPLAY_BYTES:
        raise ValueError("Log replay exceeds 128 MiB; reconcile archives explicitly")
    return selected


def _date(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def _encode_date(value: datetime | None) -> str | None:
    return value.isoformat(timespec="milliseconds") if value else None


def _job_state(job: JobState) -> dict:
    result = asdict(job)
    result["started"] = _encode_date(job.started)
    result["finished"] = _encode_date(job.finished)
    result["markers"] = {key: _encode_date(value) for key, value in job.markers.items()}
    result["last_stage_started_at"] = _encode_date(job.last_stage_started_at)
    return result


def _run_state(run: RunState) -> dict:
    return {
        "started": _encode_date(run.started),
        "finished": _encode_date(run.finished),
        "superseded": run.superseded,
        "jobs": [_job_state(job) for job in run.jobs],
    }


def _restore_parser(tenant: str, state: dict) -> TenantLogParser:
    parser = TenantLogParser(tenant)
    parser.lines_read = int(state["linesRead"])
    for raw_run in state["runs"]:
        started = _date(raw_run["started"])
        if started is None:
            raise ValueError("Persisted run has no start time")
        run = RunState(started=started, finished=_date(raw_run.get("finished")), superseded=bool(raw_run.get("superseded")))
        for raw_job in raw_run["jobs"]:
            values = dict(raw_job)
            values["started"] = _date(values.get("started"))
            values["finished"] = _date(values.get("finished"))
            values["markers"] = {key: _date(value) for key, value in values.get("markers", {}).items()}
            values["last_stage_started_at"] = _date(values.get("last_stage_started_at"))
            run.jobs.append(JobState(**values))
        if run.finished is not None:
            for job in run.jobs:
                if job.status == "running":
                    job.status = "unknown"
        parser.runs.append(run)
    parser.current = parser.runs[-1] if parser.runs else None
    return parser


def _run_fingerprint(snapshot: dict) -> str:
    payload = json.dumps(snapshot["runs"], ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


class PipelineMonitor:
    def __init__(self, log_path: Path, tenant: str, state_path: Path = DEFAULT_STATE):
        self.log_path = log_path.resolve()
        self.tenant = tenant
        self.state_path = state_path.resolve()
        self.parser: TenantLogParser
        self.cursor: dict
        self.last_sent_hash: str | None = None
        self.last_sent_at = 0.0
        if self.state_path.exists():
            state = json.loads(self.state_path.read_text(encoding="utf-8"))
            if state.get("schemaVersion") != STATE_VERSION or state.get("tenantId") != tenant or state.get("logPath") != str(self.log_path):
                raise ValueError("Monitor state does not match this tenant and log")
            self.parser = _restore_parser(tenant, state)
            self.cursor = state["cursor"]
            self.last_sent_hash = state.get("lastSentHash")
            self.last_sent_at = float(state.get("lastSentAt", 0))
        else:
            self.parser = TenantLogParser(tenant)
            for segment in log_segments(self.log_path):
                cursor = read_incremental(segment, self.parser)
                if segment == self.log_path:
                    self.cursor = cursor
            self._trim()
            self.save()

    def _trim(self) -> None:
        self.parser.runs = self.parser.runs[-3:]
        self.parser.current = self.parser.runs[-1] if self.parser.runs else None

    def _rotated_previous(self) -> Path | None:
        offset = self.cursor["offset"]
        for segment in log_segments(self.log_path)[:-1]:
            if segment.stat().st_size < offset:
                continue
            with segment.open("rb") as handle:
                digest = hashlib.sha256()
                remaining = offset
                while remaining:
                    block = handle.read(min(65536, remaining))
                    if not block:
                        break
                    digest.update(block)
                    remaining -= len(block)
            if remaining == 0 and digest.hexdigest() == self.cursor["consumedHash"]:
                return segment
        return None

    def poll(self) -> tuple[dict, bool]:
        before = _run_fingerprint(self.parser.snapshot(last=1))
        try:
            self.cursor = read_incremental(self.log_path, self.parser, self.cursor)
        except LogResetError:
            previous = self._rotated_previous()
            if previous is None:
                raise LogResetError("Log changed without a matching rotated segment; manual reconciliation required") from None
            old_cursor = {**self.cursor, "identity": [previous.stat().st_dev, previous.stat().st_ino]}
            read_incremental(previous, self.parser, old_cursor)
            self.cursor = read_incremental(self.log_path, self.parser)
        self._trim()
        snapshot = self.parser.snapshot(last=1)
        return snapshot, _run_fingerprint(snapshot) != before

    def save(self) -> None:
        state = {
            "schemaVersion": STATE_VERSION,
            "tenantId": self.tenant,
            "logPath": str(self.log_path),
            "cursor": self.cursor,
            "linesRead": self.parser.lines_read,
            "runs": [_run_state(run) for run in self.parser.runs],
            "lastSentHash": self.last_sent_hash,
            "lastSentAt": self.last_sent_at,
        }
        write_snapshot(state, self.state_path, self.log_path)

    def dispatch(self, snapshot: dict, *, send: bool, output: Path, heartbeat_seconds: int, allow_local_http: bool = False, now: float | None = None) -> bool:
        fingerprint = _run_fingerprint(snapshot)
        now = time.time() if now is None else now
        changed = fingerprint != self.last_sent_hash
        if changed:
            write_snapshot(snapshot, output, self.log_path)
        if send and (changed or now - self.last_sent_at >= heartbeat_seconds):
            send_snapshot(snapshot, os.environ.get("PIPELINE_AGENT_URL", ""), os.environ.get("PIPELINE_AGENT_KEY", ""), allow_local_http=allow_local_http)
            self.last_sent_hash = fingerprint
            self.last_sent_at = now
        elif not send:
            self.last_sent_hash = fingerprint
        self.save()
        return changed


def main() -> None:
    cli = argparse.ArgumentParser(description="Observe a tenant log without running the ETL")
    cli.add_argument("--log", required=True, type=Path)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--state", type=Path, default=DEFAULT_STATE)
    cli.add_argument("--out", type=Path, default=DEFAULT_SNAPSHOT)
    cli.add_argument("--interval", type=int, default=30, help="Polling interval, 5 to 3600 seconds")
    cli.add_argument("--heartbeat", type=int, default=120, help="Send interval when the run is unchanged")
    cli.add_argument("--send", action="store_true")
    cli.add_argument("--once", action="store_true", help="Read one interval and exit, useful for a scheduler")
    cli.add_argument("--allow-local-http", action="store_true")
    cli.add_argument("--reconcile-fixture-sqlite", type=Path, help="Explicit read-only SQLite fixture; never a production DB")
    cli.add_argument("--reconcile-out", type=Path, help="Sanitized fixture result outside _PY")
    args = cli.parse_args()
    if (args.reconcile_fixture_sqlite is None) != (args.reconcile_out is None):
        cli.error("--reconcile-fixture-sqlite and --reconcile-out must be provided together")
    if not 5 <= args.interval <= 3600 or not 30 <= args.heartbeat <= 3600:
        cli.error("interval must be 5..3600 and heartbeat 30..3600 seconds")
    monitor = PipelineMonitor(args.log, args.tenant, args.state)
    print(f"Monitoring {args.tenant}; no ETL commands will be executed", flush=True)
    while True:
        try:
            snapshot, _ = monitor.poll()
            changed = monitor.dispatch(snapshot, send=args.send, output=args.out, heartbeat_seconds=args.heartbeat, allow_local_http=args.allow_local_http)
            if args.reconcile_fixture_sqlite is not None:
                reconcile_fixture(snapshot, args.reconcile_fixture_sqlite, args.reconcile_out)
            if changed:
                print(f"Observed a change in {args.tenant}; result remains unconfirmed until reconciled", flush=True)
        except LogResetError as exc:
            print(f"Monitor stopped: {exc}", file=sys.stderr)
            raise SystemExit(2) from None
        except (OSError, RuntimeError, ValueError) as exc:
            # Keep the cursor and retry an outbound failure at the next poll.
            print(f"Monitor retrying after {type(exc).__name__}", file=sys.stderr, flush=True)
            if args.once:
                raise SystemExit(2) from None
        if args.once:
            break
        time.sleep(args.interval)


if __name__ == "__main__":
    main()
