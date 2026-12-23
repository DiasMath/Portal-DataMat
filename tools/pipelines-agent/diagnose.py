"""Offline, opt-in diagnostics for the read-only pipeline monitor."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from command_plan import TENANT_ID
from monitor import STATE_VERSION, _restore_parser, log_segments


HASH = re.compile(r"[0-9a-f]{64}\Z")


def _prefix_matches(path: Path, offset: int, digest: str) -> bool:
    if path.stat().st_size < offset:
        return False
    hasher = hashlib.sha256()
    with path.open("rb") as stream:
        remaining = offset
        while remaining:
            chunk = stream.read(min(65536, remaining))
            if not chunk:
                return False
            hasher.update(chunk)
            remaining -= len(chunk)
    return hasher.hexdigest() == digest


def _endpoint_valid(url: str, allow_local_http: bool) -> bool:
    try:
        parsed = urlsplit(url)
        local = allow_local_http and parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
        return bool((parsed.scheme == "https" or local) and parsed.hostname and not parsed.username
                    and not parsed.password and not parsed.query and not parsed.fragment
                    and parsed.path == "/api/pipelines/agent/snapshot")
    except ValueError:
        return False


def diagnose(log: Path, tenant: str, state: Path, *, time_zone: str, check_send: bool = False,
             endpoint: str = "", key: str = "", allow_local_http: bool = False) -> dict:
    """Return only issue codes and counts; never output paths, key, URL or log text."""
    issues: list[str] = []
    warnings: list[str] = []
    if not TENANT_ID.fullmatch(tenant):
        issues.append("invalid_tenant")
    try:
        ZoneInfo(time_zone)
    except (ZoneInfoNotFoundError, ValueError, TypeError):
        issues.append("invalid_time_zone")
    state_is_link = state.is_symlink()
    log = log.resolve()
    state = state.resolve()
    if state_is_link:
        issues.append("state_is_symbolic_link")
    if any(part.lower() == "_py" for part in state.parts):
        issues.append("state_inside_etl_checkout")
    try:
        segments = log_segments(log)
        for segment in segments:
            with segment.open("rb") as stream:
                stream.read(1)
    except (OSError, ValueError):
        segments = []
        issues.append("log_missing_unreadable_or_rotated_gap")
    if check_send:
        if not _endpoint_valid(endpoint, allow_local_http):
            issues.append("invalid_snapshot_endpoint")
        if len(key) < 32 or "\r" in key or "\n" in key:
            issues.append("missing_or_invalid_agent_key")
    if state.exists() and not state_is_link:
        try:
            if not state.is_file() or state.stat().st_size > 2 * 1024 * 1024:
                raise ValueError("invalid state file")
            raw = json.loads(state.read_text(encoding="utf-8"))
            cursor = raw["cursor"]
            offset = cursor["offset"]
            digest = cursor["consumedHash"]
            identity = cursor["identity"]
            prefix_length = cursor["prefixLength"]
            tail_length = cursor["tailLength"]
            if (raw.get("schemaVersion") != STATE_VERSION or raw.get("tenantId") != tenant
                    or raw.get("logPath") != str(log) or type(offset) is not int or offset < 0
                    or not isinstance(digest, str) or not HASH.fullmatch(digest)
                    or not isinstance(identity, list) or len(identity) != 2
                    or any(type(item) is not int for item in identity)
                    or type(prefix_length) is not int or type(tail_length) is not int
                    or not 0 <= prefix_length <= min(128, offset)
                    or not 0 <= tail_length <= min(128, offset)
                    or (prefix_length > 0 and not HASH.fullmatch(str(cursor.get("prefixHash", ""))))
                    or (tail_length > 0 and not HASH.fullmatch(str(cursor.get("tailHash", ""))))
                    or type(raw["linesRead"]) is not int or raw["linesRead"] < 0
                    or not isinstance(raw["runs"], list)):
                raise ValueError("state mismatch")
            _restore_parser(tenant, raw)
            active_identity = [log.stat().st_dev, log.stat().st_ino] if segments else None
            if segments and identity == active_identity and _prefix_matches(log, offset, digest):
                pass
            elif segments and any(_prefix_matches(segment, offset, digest) for segment in segments[:-1]):
                warnings.append("cursor_rotation_pending")
            elif segments:
                issues.append("cursor_does_not_match_logs")
        except (OSError, ValueError, KeyError, TypeError, AttributeError, json.JSONDecodeError):
            issues.append("state_missing_fields_or_unreadable")
    elif not state_is_link:
        warnings.append("cursor_not_initialized")
    status = "blocked" if issues else "initializing" if warnings else "ready"
    return {"schemaVersion": 1, "status": status, "checks": {"logSegments": len(segments),
            "cursorPresent": state.exists(), "sendChecked": check_send}, "issues": issues, "warnings": warnings}


def main() -> None:
    cli = argparse.ArgumentParser(description="Offline monitor diagnostics; never connects to network or MySQL")
    cli.add_argument("--log", required=True, type=Path)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--state", required=True, type=Path)
    cli.add_argument("--time-zone", required=True)
    cli.add_argument("--check-send", action="store_true", help="Validate endpoint/key shape without network")
    cli.add_argument("--allow-local-http", action="store_true")
    args = cli.parse_args()
    result = diagnose(args.log, args.tenant, args.state, time_zone=args.time_zone,
                      check_send=args.check_send, endpoint=os.environ.get("PIPELINE_AGENT_URL", ""),
                      key=os.environ.get("PIPELINE_AGENT_KEY", ""), allow_local_http=args.allow_local_http)
    print(json.dumps(result, separators=(",", ":")))
    raise SystemExit({"ready": 0, "initializing": 1, "blocked": 2}[result["status"]])


if __name__ == "__main__":
    main()
