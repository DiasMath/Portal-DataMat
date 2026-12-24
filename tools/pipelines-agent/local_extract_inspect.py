"""Static gate for bounded API samples. Reads tenant syntax; never imports tenant modules."""
from __future__ import annotations

import argparse
import contextlib
import json
import os
import sys
from pathlib import Path

from local_api_preview import PreviewError, read_job_and_mapping


def inspect(root: Path, tenant: str, jobs: list[str]) -> dict:
    if not isinstance(jobs, list) or not 1 <= len(jobs) <= 30 or any(not isinstance(job, str) for job in jobs):
        return {"status": "error", "errorCode": "INVALID_REQUEST"}
    unsupported: list[dict[str, str]] = []
    for job_name in jobs:
        try:
            job, _ = read_job_and_mapping(root, tenant, job_name)
            endpoint = getattr(job, "endpoint", None)
            if getattr(job, "parent_sync", None) or not isinstance(endpoint, str) or "{" in endpoint or "}" in endpoint:
                raise PreviewError("PARENT_JOB_UNSUPPORTED")
            if not endpoint or endpoint.startswith("/") or "?" in endpoint or "#" in endpoint or "\\" in endpoint or any(part in (".", "..") for part in endpoint.split("/")):
                raise PreviewError("ENDPOINT_DENIED")
        except PreviewError as exc:
            unsupported.append({"jobName": job_name, "errorCode": exc.code})
        except Exception:
            unsupported.append({"jobName": job_name, "errorCode": "CONFIG_UNAVAILABLE"})
    return {"status": "ok" if not unsupported else "unsupported", "unsupported": unsupported}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--tenant", required=True)
    args = parser.parse_args()
    with open(os.devnull, "w", encoding="utf-8") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        try:
            raw = sys.stdin.buffer.read(4097)
            if len(raw) > 4096:
                result = {"status": "error", "errorCode": "INVALID_REQUEST"}
            else:
                result = inspect(args.root, args.tenant, json.loads(raw))
        except Exception:
            result = {"status": "error", "errorCode": "CONFIG_UNAVAILABLE"}
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
