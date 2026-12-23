"""One-shot log observer. Local snapshot by default; HTTPS upload is opt-in."""

from __future__ import annotations

import argparse
import json
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from log_parser import TenantLogParser, read_incremental
from reconcile import reconcile_fixture


MAX_PAYLOAD_BYTES = 512 * 1024
DEFAULT_OUTPUT = Path(__file__).resolve().parent / "snapshot.json"


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        # Never forward the agent Bearer key to a redirect target.
        return None


def build_snapshot(log_path: Path, tenant: str) -> dict:
    parser = TenantLogParser(tenant)
    read_incremental(log_path, parser)
    return parser.snapshot(last=1)


def write_snapshot(snapshot: dict, output: Path, log_path: Path) -> int:
    output = output.resolve()
    # The log may live several directories below the checkout. Resolve output
    # itself and reject every path inside an _PY tree, including nested logs.
    if any(part.lower() == "_py" for part in output.parts):
        raise ValueError("Output must remain outside the _PY directory")
    output.parent.mkdir(parents=True, exist_ok=True)
    data = json.dumps(snapshot, ensure_ascii=False, indent=2).encode("utf-8")
    temp_name = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", dir=output.parent, prefix=".pipeline-snapshot-", suffix=".tmp", delete=False) as temp:
            temp.write(data)
            temp_name = temp.name
        os.replace(temp_name, output)
    finally:
        if temp_name and os.path.exists(temp_name):
            os.unlink(temp_name)
    return len(data)


def send_snapshot(snapshot: dict, url: str, key: str, *, allow_local_http: bool = False) -> dict:
    parsed = urlsplit(url)
    local_http = allow_local_http and parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    if (parsed.scheme != "https" and not local_http) or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("PIPELINE_AGENT_URL must be HTTPS, or explicit HTTP loopback for local tests, without credentials or query")
    if parsed.path != "/api/pipelines/agent/snapshot":
        raise ValueError("PIPELINE_AGENT_URL must target /api/pipelines/agent/snapshot")
    if len(key) < 32 or "\r" in key or "\n" in key:
        raise ValueError("PIPELINE_AGENT_KEY is missing or invalid")
    payload = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(payload) > MAX_PAYLOAD_BYTES:
        raise ValueError("Sanitized snapshot exceeds the 512 KiB ingest limit")
    request = Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
        method="POST",
    )
    # urllib verifies HTTPS certificates by default. Never print the response
    # body: server errors may accidentally contain sensitive metadata.
    with build_opener(_NoRedirect).open(request, timeout=15) as response:
        if response.status != 200:
            raise RuntimeError(f"Snapshot endpoint returned HTTP {response.status}")
        result = json.load(response)
    if result.get("accepted") is not True or result.get("tenantId") != snapshot.get("tenantId"):
        raise RuntimeError("Snapshot endpoint did not confirm the expected tenant")
    return {"accepted": True, "tenantId": result["tenantId"], "receivedAt": result.get("receivedAt")}


def main() -> None:
    cli = argparse.ArgumentParser(description="Observe a DataMat tenant log once")
    cli.add_argument("--log", required=True, type=Path)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--out", type=Path, default=DEFAULT_OUTPUT)
    cli.add_argument("--send", action="store_true", help="Explicitly POST sanitized snapshot via HTTPS")
    cli.add_argument("--allow-local-http", action="store_true", help="Allow HTTP only to loopback for local integration tests")
    cli.add_argument("--reconcile-fixture-sqlite", type=Path, help="Explicit read-only SQLite fixture")
    cli.add_argument("--reconcile-out", type=Path, help="Sanitized fixture result outside _PY")
    args = cli.parse_args()
    if (args.reconcile_fixture_sqlite is None) != (args.reconcile_out is None):
        cli.error("--reconcile-fixture-sqlite and --reconcile-out must be provided together")

    snapshot = build_snapshot(args.log, args.tenant)
    byte_count = write_snapshot(snapshot, args.out, args.log)
    print(f"Local snapshot saved: {len(snapshot['runs'])} run(s), {byte_count} bytes")
    if args.reconcile_fixture_sqlite is not None:
        result = reconcile_fixture(snapshot, args.reconcile_fixture_sqlite, args.reconcile_out)
        print(f"Fixture reconciliation: ETL {result['etl']['status']}; gateway {result['gateway']['status']}")
    if args.send:
        url = os.environ.get("PIPELINE_AGENT_URL", "")
        key = os.environ.get("PIPELINE_AGENT_KEY", "")
        result = send_snapshot(snapshot, url, key, allow_local_http=args.allow_local_http)
        print(f"Snapshot accepted for {result['tenantId']}")


if __name__ == "__main__":
    main()
