"""Opt-in command polling bridge. Only the synthetic LocalRunner is supported."""

from __future__ import annotations

import json
import argparse
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import Request, build_opener

from command_plan import TENANT_ID
from local_runner import COMMAND_ID, CommandRequest, GateClosed, LocalRunner, RunnerPolicy
from observer import _NoRedirect


LEASE_TOKEN = re.compile(r"[A-Za-z0-9_-]{32,128}\Z")
OUTCOMES = {"synthetic_exit_0", "synthetic_nonzero", "timeout_or_launch_uncertain", "interrupted", "gate_closed", "invalid_plan"}
MAX_RESPONSE_BYTES = 32 * 1024


class QueueError(RuntimeError):
    """Queue request or response failed validation; details omit secrets."""


class QueueClient:
    def __init__(self, endpoint: str, tenant: str, key: str, *, allow_local_http: bool = False):
        parsed = urlsplit(endpoint)
        local = allow_local_http and parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
        if (parsed.scheme != "https" and not local) or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path != "/api/pipelines/agent/commands":
            raise ValueError("Queue endpoint must be exact HTTPS path or explicit loopback HTTP")
        if not TENANT_ID.fullmatch(tenant):
            raise ValueError("Invalid tenant")
        if len(key) < 32 or "\r" in key or "\n" in key:
            raise ValueError("Invalid tenant agent key")
        self.origin = f"{parsed.scheme}://{parsed.netloc}"
        self.tenant = tenant
        self.key = key
        self.opener = build_opener(_NoRedirect)

    def _request(self, method: str, path: str, payload: dict | None = None, lease: str | None = None) -> dict:
        data = json.dumps(payload, separators=(",", ":")).encode("utf-8") if payload is not None else None
        headers = {"Authorization": "Bearer " + self.key, "Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        if lease is not None:
            if not LEASE_TOKEN.fullmatch(lease):
                raise ValueError("Invalid lease token")
            headers["X-Command-Lease"] = lease
        request = Request(self.origin + path, data=data, headers=headers, method=method)
        try:
            with self.opener.open(request, timeout=10) as response:
                if response.status < 200 or response.status >= 300:
                    raise QueueError("Queue returned a non-success status")
                if response.headers.get_content_type() != "application/json":
                    raise QueueError("Queue returned non-JSON content")
                body = response.read(MAX_RESPONSE_BYTES + 1)
        except QueueError:
            raise
        except Exception as exc:
            # Never print a server response or a URL containing authorization.
            raise QueueError("Queue transport failed") from exc
        if len(body) > MAX_RESPONSE_BYTES:
            raise QueueError("Queue response exceeds size limit")
        try:
            result = json.loads(body)
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise QueueError("Queue returned invalid JSON") from exc
        if not isinstance(result, dict):
            raise QueueError("Queue response is not an object")
        return result

    def poll(self) -> CommandRequest | None:
        query = urlencode({"tenantId": self.tenant})
        response = self._request("GET", "/api/pipelines/agent/commands?" + query)
        command = response.get("command")
        if command is None:
            return None
        if not isinstance(command, dict) or command.get("tenantId") != self.tenant:
            raise QueueError("Command tenant does not match this agent")
        if command.get("executionMode") != "synthetic":
            raise QueueError("Synthetic bridge cannot claim a real preview command")
        command_id = command.get("id")
        if not isinstance(command_id, str) or not COMMAND_ID.fullmatch(command_id):
            raise QueueError("Invalid command identity")
        expires_at = command.get("expiresAt")
        if not isinstance(expires_at, str):
            raise QueueError("Invalid command expiration")
        try:
            expiry = datetime.fromisoformat(expires_at.replace("Z", "+00:00"))
        except ValueError as exc:
            raise QueueError("Invalid command expiration") from exc
        if expiry.tzinfo is None or expiry.utcoffset() != timezone.utc.utcoffset(expiry):
            raise QueueError("Command expiration must be UTC")
        mode = command.get("mode")
        job = command.get("job")
        rows = command.get("rows")
        if not isinstance(mode, str) or (job is not None and not isinstance(job, str)) or (rows is not None and type(rows) is not int):
            raise QueueError("Invalid command fields")
        return CommandRequest(command_id=command_id, mode=mode, tenant=self.tenant, job=job, rows=rows, expires_at=expiry.timestamp())

    def claim(self, command_id: str) -> str:
        if not COMMAND_ID.fullmatch(command_id):
            raise ValueError("Invalid command identity")
        path = f"/api/pipelines/agent/commands/{quote(command_id)}/claim?" + urlencode({"tenantId": self.tenant})
        result = self._request("POST", path, {})
        lease = result.get("leaseToken")
        if result.get("state") != "claimed" or not isinstance(lease, str) or not LEASE_TOKEN.fullmatch(lease):
            raise QueueError("Claim was not confirmed with a valid lease")
        return lease

    def event(self, command_id: str, lease: str, state: str, outcome: str | None = None) -> None:
        if not COMMAND_ID.fullmatch(command_id) or state not in {"started", "finished", "unknown", "rejected"}:
            raise ValueError("Invalid command event")
        if outcome is not None and outcome not in OUTCOMES:
            raise ValueError("Invalid command outcome")
        if state == "rejected" and outcome not in {"gate_closed", "invalid_plan"}:
            raise ValueError("Rejected commands require a closed reason")
        payload = {"state": state}
        if outcome is not None:
            payload["outcome"] = outcome
        path = f"/api/pipelines/agent/commands/{quote(command_id)}/events?" + urlencode({"tenantId": self.tenant})
        result = self._request("POST", path, payload, lease)
        if result.get("state") != state:
            raise QueueError("Command event was not acknowledged")


def poll_once(client: QueueClient, runner: LocalRunner) -> str | None:
    """Claim and run at most one synthetic command; never starts real _PY."""
    command = client.poll()
    if command is None:
        return None
    # The local runner validates allowlists before launch. A repeated command
    # is served from the durable ledger without executing again.
    lease = client.claim(command.command_id)
    prior = runner.lookup(command.command_id)
    if prior is not None:
        try:
            prior = runner.submit(command, synthetic=True)
        except (GateClosed, ValueError):
            client.event(command.command_id, lease, "unknown", "interrupted")
            return command.command_id
        if prior.state == "finished":
            client.event(command.command_id, lease, "started")
            client.event(command.command_id, lease, "finished", prior.outcome)
        else:
            client.event(command.command_id, lease, "unknown", "interrupted")
        return command.command_id
    try:
        record = runner.submit(command, synthetic=True, on_started=lambda: client.event(command.command_id, lease, "started"))
    except (GateClosed, ValueError) as exc:
        if runner.lookup(command.command_id) is None:
            outcome = "gate_closed" if isinstance(exc, GateClosed) else "invalid_plan"
            client.event(command.command_id, lease, "rejected", outcome)
        else:
            client.event(command.command_id, lease, "unknown", "interrupted")
        return command.command_id
    final_state = "finished" if record.state == "finished" else "unknown"
    client.event(command.command_id, lease, final_state, record.outcome if record.outcome in OUTCOMES else "interrupted")
    return command.command_id


def _absolute_outside_py(raw: str, label: str, *, must_exist: bool) -> Path:
    path = Path(raw)
    if not path.is_absolute():
        raise ValueError(label + " must be an absolute path")
    resolved = path.resolve(strict=must_exist)
    if any(part.lower() == "_py" for part in resolved.parts):
        raise ValueError(label + " must stay outside _PY")
    if path.is_symlink():
        raise ValueError(label + " must not be a symbolic link")
    return resolved


def _minute(text: str) -> int:
    if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", text):
        raise ValueError("Scheduled window must use HH:MM")
    hour, minute = map(int, text.split(":"))
    return hour * 60 + minute


def _jobs_from_file(path: Path, tenant: str) -> tuple[str, ...]:
    if path.stat().st_size > 64 * 1024:
        raise ValueError("Job allowlist file exceeds 64 KiB")
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or set(data) != {"tenantId", "jobs"} or data["tenantId"] != tenant or not isinstance(data["jobs"], list):
        raise ValueError("Invalid job allowlist format or tenant")
    jobs = data["jobs"]
    if len(jobs) > 1000 or any(not isinstance(job, str) or not 1 <= len(job) <= 128 for job in jobs) or len(set(jobs)) != len(jobs):
        raise ValueError("Invalid job allowlist entries")
    return tuple(jobs)


def main() -> None:
    cli = argparse.ArgumentParser(description="Poll one synthetic Portal command; real _PY execution is disabled")
    cli.add_argument("--once", action="store_true", help="Required: perform exactly one poll")
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--endpoint", required=True)
    cli.add_argument("--synthetic-project", required=True)
    cli.add_argument("--ledger", required=True)
    cli.add_argument("--jobs-allowlist-file", required=True)
    cli.add_argument("--nightly-active-marker", required=True)
    cli.add_argument("--blocked-start", required=True)
    cli.add_argument("--blocked-end", required=True)
    cli.add_argument("--timeout", type=int, default=30)
    cli.add_argument("--allow-local-http", action="store_true", help="Only loopback for local tests")
    args = cli.parse_args()
    if not args.once:
        cli.error("--once is required; no daemon is available")
    try:
        project = _absolute_outside_py(args.synthetic_project, "Synthetic project", must_exist=True)
        ledger = _absolute_outside_py(args.ledger, "Ledger", must_exist=False)
        allowlist = _absolute_outside_py(args.jobs_allowlist_file, "Job allowlist", must_exist=True)
        marker = _absolute_outside_py(args.nightly_active_marker, "Nightly marker", must_exist=False)
        jobs = _jobs_from_file(allowlist, args.tenant)
        policy = RunnerPolicy(
            python_executable=Path(sys.executable), project_root=project, ledger_path=ledger,
            allowed_tenants=(args.tenant,), allowed_jobs_by_tenant={args.tenant: jobs},
            nightly_observer=lambda: marker.exists(),
            scheduled_window=(_minute(args.blocked_start), _minute(args.blocked_end)),
            timeout_seconds=args.timeout,
        )
        runner = LocalRunner(policy)
        client = QueueClient(args.endpoint, args.tenant, os.environ.get("PIPELINE_COMMAND_AGENT_KEY", ""), allow_local_http=args.allow_local_http)
        result = poll_once(client, runner)
    except (QueueError, GateClosed, ValueError, OSError, json.JSONDecodeError):
        cli.exit(2, "Synthetic command poll failed or was blocked; inspect local state without exposing secrets.\n")
    if result:
        record = runner.lookup(result)
        print("Synthetic command state: " + (record.state if record else "rejected"))
    else:
        print("No queued command.")


if __name__ == "__main__":
    main()
