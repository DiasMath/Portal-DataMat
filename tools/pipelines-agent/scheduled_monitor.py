"""Single-shot Task Scheduler wrapper for the read-only monitor.

No task registration is performed here. Status contains only a code and time.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from command_plan import TENANT_ID


def _outside_source(path: Path, source_root: Path) -> Path:
    if not path.is_absolute():
        raise ValueError("Task paths must be absolute")
    resolved = path.resolve()
    if resolved.is_relative_to(source_root.resolve()):
        raise ValueError("Task state paths must stay outside the ETL checkout")
    return resolved


def _lock(handle) -> bool:
    if os.name == "nt":
        import msvcrt
        if handle.seek(0, os.SEEK_END) == 0:
            handle.write(b"0")
            handle.flush()
        handle.seek(0)
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            return False
    else:
        import fcntl
        try:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return False
    return True


def _status_file(path: Path, tenant: str, state: str, exit_code: int) -> None:
    result = {"schemaVersion": 1, "tenantId": tenant, "state": state, "exitCode": exit_code,
              "recordedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")}
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile("w", dir=path.parent, prefix=".monitor-status-", suffix=".tmp", encoding="utf-8", delete=False) as stream:
            json.dump(result, stream, separators=(",", ":"))
            temporary = stream.name
        os.replace(temporary, path)
    finally:
        if temporary and os.path.exists(temporary):
            os.unlink(temporary)


def run_once(*, source_root: Path, log: Path, tenant: str, state: Path, output: Path,
             lock_path: Path, status_path: Path, send: bool, timeout_seconds: int = 90) -> int:
    if not TENANT_ID.fullmatch(tenant) or not 10 <= timeout_seconds <= 3600:
        raise ValueError("Invalid task tenant or timeout")
    source_root = source_root.resolve(strict=True)
    logs_root = (source_root / "logs").resolve(strict=True)
    if not source_root.is_dir() or not logs_root.is_dir() or not logs_root.is_relative_to(source_root):
        raise ValueError("Source log directory is invalid")
    if not log.is_absolute():
        raise ValueError("Log must be an existing absolute file under source logs")
    resolved_log = log.resolve(strict=True)
    if not resolved_log.is_file() or not resolved_log.is_relative_to(logs_root):
        raise ValueError("Log must be an existing absolute file under source logs")
    paths = [_outside_source(path, source_root) for path in (state, output, lock_path, status_path)]
    state, output, lock_path, status_path = paths
    if len(set(paths)) != len(paths) or any(path.is_symlink() for path in (state, output, lock_path, status_path)):
        raise ValueError("Task output paths must be distinct non-links")
    if send and (len(os.environ.get("PIPELINE_AGENT_KEY", "")) < 32 or not os.environ.get("PIPELINE_AGENT_URL")):
        raise ValueError("Snapshot send environment is not configured")
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with lock_path.open("a+b") as handle:
        if not _lock(handle):
            _status_file(status_path, tenant, "busy", 3)
            return 3
        command = [sys.executable, str(Path(__file__).resolve().parent / "monitor.py"),
                   "--log", str(resolved_log), "--tenant", tenant, "--state", str(state),
                   "--out", str(output), "--once"]
        if send:
            command.append("--send")
        allowed_environment = {"SYSTEMROOT", "WINDIR", "TEMP", "TMP", "PATH"}
        if send:
            allowed_environment.update({"PIPELINE_AGENT_URL", "PIPELINE_AGENT_KEY"})
        environment = {key: value for key, value in os.environ.items() if key.upper() in allowed_environment}
        try:
            result = subprocess.run(command, cwd=Path(__file__).resolve().parent, env=environment,
                                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                    timeout=timeout_seconds, shell=False, check=False)
            code = 0 if result.returncode == 0 else 2
            state_name = "observation_completed" if code == 0 else "observation_failed"
        except (subprocess.TimeoutExpired, OSError):
            code = 2
            state_name = "observation_uncertain"
        _status_file(status_path, tenant, state_name, code)
        return code


def main() -> None:
    cli = argparse.ArgumentParser(description="Read-only, one-shot monitor wrapper; no task installation")
    for name in ("source-root", "log", "state", "out", "lock", "status"):
        cli.add_argument("--" + name, required=True, type=Path)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--send", action="store_true")
    args = cli.parse_args()
    try:
        code = run_once(source_root=args.source_root, log=args.log, tenant=args.tenant,
                        state=args.state, output=args.out, lock_path=args.lock, status_path=args.status,
                        send=args.send)
    except (OSError, ValueError):
        cli.exit(2, "Monitor task configuration blocked.\n")
    raise SystemExit(code)


if __name__ == "__main__":
    main()
