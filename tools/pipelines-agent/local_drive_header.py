"""Read only row one of an allowlisted native Google Sheet in Drive.

The service account is local to the _PY checkout. No tenant code, ETL, export,
binary download or database connection is executed.
"""
from __future__ import annotations

import argparse
import contextlib
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sys
from typing import Callable
from urllib.parse import quote

from local_sheets_header import _credential_info, _google_fetch, first_row_range
from source_header_probe import HeaderUnavailable, drive_native_sheet_header


TENANT = re.compile(r"[A-Za-z0-9_-]{1,64}\Z")
NAME = re.compile(r"[\w .-]{1,100}\Z", re.UNICODE)
DRIVE_ID = re.compile(r"[A-Za-z0-9_-]{8,128}\Z")
LONG_TOKEN = re.compile(r"[A-Za-z0-9_-]{48,}")
DRIVE_METADATA_SCOPE = "https://www.googleapis.com/auth/drive.metadata.readonly"
MAX_BODY_BYTES = 4096
MAX_FIELDS = 50
SECRET_REF = ".secrets/google_credentials.json"


def parse_allowlist(raw: str) -> dict[tuple[str, str], dict[str, str]]:
    if not isinstance(raw, str) or len(raw.encode("utf-8")) > 16384:
        raise ValueError("Invalid Drive allowlist")
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError("Invalid Drive allowlist") from exc
    if not isinstance(parsed, dict) or not 1 <= len(parsed) <= 50:
        raise ValueError("Invalid Drive allowlist")
    result: dict[tuple[str, str], dict[str, str]] = {}
    for tenant, sources in parsed.items():
        if not isinstance(tenant, str) or not TENANT.fullmatch(tenant) or not isinstance(sources, dict) or not 1 <= len(sources) <= 50:
            raise ValueError("Invalid Drive allowlist")
        for source, entry in sources.items():
            if (not isinstance(source, str) or not NAME.fullmatch(source) or LONG_TOKEN.search(source)
                    or not isinstance(entry, dict)
                    or set(entry) != {"connectionRef", "objectRef", "googleFileRef", "spreadsheetId", "sheetRange", "credentialRef"}):
                raise ValueError("Invalid Drive allowlist")
            if (any(not isinstance(entry[key], str) or not NAME.fullmatch(entry[key]) or LONG_TOKEN.search(entry[key])
                    for key in ("connectionRef", "objectRef", "googleFileRef"))
                    or not isinstance(entry["spreadsheetId"], str) or not DRIVE_ID.fullmatch(entry["spreadsheetId"])
                    or not isinstance(entry["sheetRange"], str) or entry["credentialRef"] != SECRET_REF):
                raise ValueError("Invalid Drive allowlist")
            first_row_range(entry["sheetRange"])
            result[(tenant, source)] = dict(entry)
    return result


def _drive_metadata(file_id: str, credential_info: dict) -> dict:
    from google.oauth2 import service_account
    from google.auth.transport.requests import Request
    import requests

    class NoRedirectSession(requests.Session):
        def request(self, method, url, **kwargs):
            kwargs["allow_redirects"] = False
            return super().request(method, url, **kwargs)

    session = NoRedirectSession()
    session.trust_env = False
    try:
        credentials = service_account.Credentials.from_service_account_info(
            credential_info, scopes=[DRIVE_METADATA_SCOPE])
        credentials.refresh(Request(session=session))
        url = "https://www.googleapis.com/drive/v3/files/" + quote(file_id, safe="") + "?fields=id%2CmimeType"
        response = session.get(url, headers={"Authorization": "Bearer " + credentials.token},
                               timeout=(5, 10), stream=True)
        try:
            if response.status_code != 200 or not response.headers.get("content-type", "").lower().startswith("application/json"):
                raise HeaderUnavailable("SOURCE_UNAVAILABLE")
            length = response.headers.get("content-length")
            if length is not None and (not length.isdecimal() or int(length) > MAX_BODY_BYTES):
                raise HeaderUnavailable("SOURCE_UNAVAILABLE")
            chunks, size = [], 0
            for chunk in response.iter_content(1024):
                size += len(chunk)
                if size > MAX_BODY_BYTES:
                    raise HeaderUnavailable("SOURCE_UNAVAILABLE")
                chunks.append(chunk)
            value = json.loads(b"".join(chunks).decode("utf-8"))
            if not isinstance(value, dict) or set(value) != {"id", "mimeType"}:
                raise HeaderUnavailable("SOURCE_UNAVAILABLE")
            return value
        finally:
            response.close()
    finally:
        session.close()


def read_header(root: Path, tenant: str, source_name: str, allowlist: dict[tuple[str, str], dict[str, str]],
                *, fetch_metadata: Callable[[str, dict], dict] = _drive_metadata,
                fetch_values: Callable[[str, str, dict], dict] = _google_fetch,
                credential_loader: Callable[[Path, str], dict] = _credential_info,
                captured_at: str | None = None) -> dict:
    if (not root.is_absolute() or root.is_symlink() or not TENANT.fullmatch(tenant)
            or not isinstance(source_name, str) or not NAME.fullmatch(source_name)):
        raise HeaderUnavailable("INVALID_REQUEST")
    entry = allowlist.get((tenant, source_name))
    if entry is None:
        raise HeaderUnavailable("SOURCE_UNAVAILABLE")
    first_row_range(entry["sheetRange"])  # Also bounds the selected columns.
    info = credential_loader(root.resolve(strict=True), entry["credentialRef"])
    fields = drive_native_sheet_header(entry["spreadsheetId"], entry["sheetRange"],
        lambda file_id: fetch_metadata(file_id, info),
        lambda file_id, cell_range: fetch_values(file_id, cell_range, info).get("values"))
    if len(fields) > MAX_FIELDS:
        raise HeaderUnavailable("INVALID_HEADER")
    return {"schemaVersion": 1, "tenantId": tenant, "sourceName": source_name,
            "sourceType": "google_drive", "evidence": "drive_header", "complete": False,
            "capturedAt": captured_at or datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "fields": fields}


def main() -> int:
    cli = argparse.ArgumentParser(description="Read only one native Drive Sheet header")
    cli.add_argument("--root", type=Path, required=True)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--source", required=True)
    cli.add_argument("--connect", action="store_true")
    args = cli.parse_args()
    if not args.connect:
        cli.error("--connect is required")
    with open(os.devnull, "w", encoding="utf-8") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        try:
            allowed = parse_allowlist(os.environ.get("PIPELINE_LOCAL_DRIVE_HEADER_ALLOWLIST", ""))
            output = read_header(args.root, args.tenant, args.source, allowed)
        except HeaderUnavailable as exc:
            output = {"status": "error", "errorCode": exc.code}
        except Exception:
            output = {"status": "error", "errorCode": "SOURCE_UNAVAILABLE"}
    print(json.dumps(output, ensure_ascii=False, separators=(",", ":")))
    return 0 if "status" not in output else 2


if __name__ == "__main__":
    raise SystemExit(main())
