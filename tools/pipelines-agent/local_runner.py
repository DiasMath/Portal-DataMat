"""Synthetic local runner with durable idempotency and fail-closed gates.

This module deliberately cannot execute the real _PY checkout. It tests the
command lifecycle before scheduler exclusion and DB reconciliation exist.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import subprocess
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Callable, Mapping
from zoneinfo import ZoneInfo

from command_plan import CommandPlan, Mode, plan_command


COMMAND_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{7,79}\Z")
SYNTHETIC_MARKER = ".datamat-synthetic-runner"
SYNTHETIC_MARKER_VALUE = "DATAMAT_SYNTHETIC_ONLY"


class GateClosed(RuntimeError):
    """A local safety gate prevented the command from starting."""


@dataclass(frozen=True)
class RunnerPolicy:
    python_executable: Path
    project_root: Path
    ledger_path: Path
    allowed_tenants: tuple[str, ...]
    allowed_jobs_by_tenant: Mapping[str, tuple[str, ...]]
    nightly_observer: Callable[[], bool] | None
    scheduled_window: tuple[int, int] | None  # minute of day, start inclusive
    timezone_name: str = "America/Sao_Paulo"
    timeout_seconds: int = 30


@dataclass(frozen=True)
class CommandRequest:
    command_id: str
    mode: Mode
    tenant: str
    expires_at: float
    job: str | None = None
    rows: int | None = None


@dataclass(frozen=True)
class CommandRecord:
    command_id: str
    state: str
    mode: str
    tenant: str
    created_at: float
    started_at: float | None
    finished_at: float | None
    expires_at: float
    exit_code: int | None
    outcome: str | None


def _within_window(now: datetime, window: tuple[int, int]) -> bool:
    minute = now.hour * 60 + now.minute
    start, end = window
    return start <= minute < end if start < end else minute >= start or minute < end


class LocalRunner:
    def __init__(self, policy: RunnerPolicy):
        self.policy = policy
        self.project_root = policy.project_root.resolve()
        self.ledger_path = policy.ledger_path.resolve()
        self.python = policy.python_executable.resolve()
        if not policy.python_executable.is_absolute() or not self.python.is_file():
            raise ValueError("A fixed absolute Python executable is required")
        marker = self.project_root / SYNTHETIC_MARKER
        if any(part.lower() == "_py" for part in self.project_root.parts) or marker.is_symlink() or not marker.is_file() or marker.read_text(encoding="utf-8").strip() != SYNTHETIC_MARKER_VALUE:
            raise GateClosed("Only a marked synthetic project may be used")
        script_path = self.project_root / "core" / "main.py"
        if script_path.is_symlink() or not script_path.is_file() or not script_path.resolve().is_relative_to(self.project_root):
            raise ValueError("Synthetic project has no core/main.py")
        self.script = script_path.resolve()
        if self.ledger_path.is_relative_to(self.project_root) or any(part.lower() == "_py" for part in self.ledger_path.parts):
            raise ValueError("Ledger must be outside the synthetic project and _PY")
        if not 1 <= policy.timeout_seconds <= 300:
            raise ValueError("Timeout must be 1..300 seconds")
        if policy.scheduled_window is None or not all(0 <= minute < 1440 for minute in policy.scheduled_window):
            raise GateClosed("A scheduled-load exclusion window is required")
        ZoneInfo(policy.timezone_name)
        self.ledger_path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self._connect()) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS commands (
                command_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,
                mode TEXT NOT NULL, tenant TEXT NOT NULL,
                created_at REAL NOT NULL, expires_at REAL NOT NULL,
                state TEXT NOT NULL CHECK(state IN ('accepted','started','finished','unknown')),
                started_at REAL, finished_at REAL, exit_code INTEGER, outcome TEXT
            )""")
            # A previous process may have died after starting work. Do not
            # automatically retry it: its side effects are unknown.
            db.execute("UPDATE commands SET state='unknown', outcome='interrupted' WHERE state IN ('accepted','started')")

    def _connect(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.ledger_path, timeout=5)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA busy_timeout=5000")
        return db

    @staticmethod
    def _record(row: sqlite3.Row) -> CommandRecord:
        return CommandRecord(
            command_id=row["command_id"], state=row["state"], mode=row["mode"], tenant=row["tenant"],
            created_at=row["created_at"], started_at=row["started_at"], finished_at=row["finished_at"],
            expires_at=row["expires_at"], exit_code=row["exit_code"], outcome=row["outcome"],
        )

    def lookup(self, command_id: str) -> CommandRecord | None:
        with closing(self._connect()) as db, db:
            row = db.execute("SELECT * FROM commands WHERE command_id=?", (command_id,)).fetchone()
            return self._record(row) if row else None

    def _plan(self, request: CommandRequest) -> CommandPlan:
        return plan_command(
            request.mode, request.tenant,
            allowed_tenants=self.policy.allowed_tenants,
            allowed_jobs=self.policy.allowed_jobs_by_tenant.get(request.tenant, ()),
            job=request.job, rows=request.rows,
        )

    def _check_gates(self, now: datetime) -> None:
        if _within_window(now, self.policy.scheduled_window):
            raise GateClosed("Scheduled load window is active")
        if self.policy.nightly_observer is None:
            raise GateClosed("No trusted nightly-process observer is configured")
        try:
            active = self.policy.nightly_observer()
        except Exception as exc:
            raise GateClosed("Nightly-process observation failed") from exc
        if type(active) is not bool or active:
            raise GateClosed("Nightly load may be active")

    def submit(self, request: CommandRequest, *, synthetic: bool = True, now: datetime | None = None,
               on_started: Callable[[], None] | None = None) -> CommandRecord:
        if not synthetic:
            raise GateClosed("Real execution is disabled until scheduler exclusion and DB reconciliation exist")
        if not COMMAND_ID.fullmatch(request.command_id):
            raise ValueError("Invalid command ID")
        now = now or datetime.now(ZoneInfo(self.policy.timezone_name))
        if now.tzinfo is None:
            raise ValueError("A timezone-aware clock is required")
        now_ts = now.timestamp()
        plan = self._plan(request)
        fingerprint = hashlib.sha256(json.dumps({
            "mode": request.mode, "tenant": request.tenant, "job": request.job,
            "rows": request.rows, "expiresAt": request.expires_at,
        }, sort_keys=True, separators=(",", ":")).encode()).hexdigest()

        with closing(self._connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            existing = db.execute("SELECT * FROM commands WHERE command_id=?", (request.command_id,)).fetchone()
            if existing:
                if existing["fingerprint"] != fingerprint:
                    raise ValueError("Command ID was already used with a different request")
                return self._record(existing)
            if not now_ts < request.expires_at <= now_ts + 900:
                raise GateClosed("Command expired or exceeds 15-minute validity")
            self._check_gates(now)
            if db.execute("SELECT 1 FROM commands WHERE state IN ('accepted','started','unknown') LIMIT 1").fetchone():
                raise GateClosed("Another command has an unresolved lifecycle")
            db.execute("INSERT INTO commands(command_id,fingerprint,mode,tenant,created_at,expires_at,state) VALUES(?,?,?,?,?,?,'accepted')",
                       (request.command_id, fingerprint, request.mode, request.tenant, now_ts, request.expires_at))

        with closing(self._connect()) as db, db:
            transition = db.execute("UPDATE commands SET state='started', started_at=? WHERE command_id=? AND state='accepted'", (now_ts, request.command_id))
            if transition.rowcount != 1:
                raise GateClosed("Command was interrupted before start")
        if on_started is not None:
            try:
                on_started()
            except Exception:
                # No process was launched. The remote lease may be uncertain,
                # so block local retries until the operator reconciles it.
                with closing(self._connect()) as db, db:
                    db.execute("UPDATE commands SET state='unknown', finished_at=?, outcome='interrupted' WHERE command_id=? AND state='started'",
                               (datetime.now(ZoneInfo(self.policy.timezone_name)).timestamp(), request.command_id))
                record = self.lookup(request.command_id)
                assert record is not None
                return record
        safe_environment = {key: value for key, value in os.environ.items() if key.upper() in {"SYSTEMROOT", "WINDIR", "TEMP", "TMP"}}
        safe_environment["PYTHONIOENCODING"] = "utf-8"
        safe_environment["PYTHONNOUSERSITE"] = "1"
        outcome: str
        exit_code: int | None = None
        state = "finished"
        try:
            result = subprocess.run(
                [str(self.python), "-I", str(self.script), *plan.argv[1:]],
                cwd=self.project_root, env=safe_environment, stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                timeout=self.policy.timeout_seconds, shell=False, check=False,
            )
            exit_code = result.returncode
            outcome = "synthetic_exit_0" if exit_code == 0 else "synthetic_nonzero"
        except (subprocess.TimeoutExpired, OSError):
            # A process tree may survive a timeout. Require reconciliation.
            state = "unknown"
            outcome = "timeout_or_launch_uncertain"
        with closing(self._connect()) as db, db:
            db.execute("UPDATE commands SET state=?, finished_at=?, exit_code=?, outcome=? WHERE command_id=? AND state='started'",
                       (state, datetime.now(ZoneInfo(self.policy.timezone_name)).timestamp(), exit_code, outcome, request.command_id))
        record = self.lookup(request.command_id)
        assert record is not None
        return record
