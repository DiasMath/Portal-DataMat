"""Bounded Google Sheets header reader for allowlisted _PY jobs.

Only the first row of a fixed sheet range is requested. Tenant code is parsed
as syntax, never imported or executed. No CSV, database, or ETL code runs.
"""
from __future__ import annotations

import argparse
import ast
import contextlib
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sys
from typing import Callable
from urllib.parse import quote

from local_api_preview import PreviewError, _assignments, _constructor, _literal, _static_file


TENANT = re.compile(r"[A-Za-z0-9_-]{1,64}\Z")
NAME = re.compile(r"[\w .-]{1,100}\Z", re.UNICODE)
SHEET_ID = re.compile(r"[A-Za-z0-9_-]{20,150}\Z")
SHEET_RANGE = re.compile(r"([A-Za-z_][A-Za-z0-9_ ]{0,79})!([A-Z]{1,2})(?:1)?:([A-Z]{1,2})(?:[1-9]\d{0,6})?\Z")
FIELD = re.compile(r"[\w][\w ./-]{0,119}\Z", re.UNICODE)
LONG_TOKEN = re.compile(r"[A-Za-z0-9_-]{48,}")
SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly"
MAX_CREDENTIAL_BYTES = 16 * 1024
MAX_BODY_BYTES = 16 * 1024
MAX_FIELDS = 50


def parse_allowlist(raw: str) -> dict[tuple[str, str], dict[str, str]]:
    if not isinstance(raw, str) or len(raw.encode("utf-8")) > 16384:
        raise ValueError("Invalid Sheets allowlist")
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError("Invalid Sheets allowlist") from exc
    if not isinstance(parsed, dict) or not 1 <= len(parsed) <= 50:
        raise ValueError("Invalid Sheets allowlist")
    result: dict[tuple[str, str], dict[str, str]] = {}
    for tenant, sources in parsed.items():
        if not isinstance(tenant, str) or not TENANT.fullmatch(tenant) or not isinstance(sources, dict) or not 1 <= len(sources) <= 50:
            raise ValueError("Invalid Sheets allowlist")
        for source, value in sources.items():
            if not isinstance(source, str) or not NAME.fullmatch(source) or LONG_TOKEN.search(source) or not isinstance(value, dict) or set(value) != {"jobName", "spreadsheetId", "sheetRange", "credentialRef"}:
                raise ValueError("Invalid Sheets allowlist")
            job, sheet_id, sheet_range, credential = (value[key] for key in ("jobName", "spreadsheetId", "sheetRange", "credentialRef"))
            if (not isinstance(job, str) or not NAME.fullmatch(job) or LONG_TOKEN.search(job) or not isinstance(sheet_id, str)
                    or not SHEET_ID.fullmatch(sheet_id) or not isinstance(sheet_range, str) or not SHEET_RANGE.fullmatch(sheet_range)
                    or credential != ".secrets/google_credentials.json"):
                raise ValueError("Invalid Sheets allowlist")
            result[(tenant, source)] = dict(value)
    return result


def _column_number(value: str) -> int:
    number = 0
    for char in value:
        number = number * 26 + ord(char) - ord("A") + 1
    return number


def first_row_range(sheet_range: str) -> tuple[str, int]:
    match = SHEET_RANGE.fullmatch(sheet_range)
    if not match:
        raise ValueError("Unsupported Sheets range")
    sheet, first, last = match.groups()
    width = _column_number(last) - _column_number(first) + 1
    if not 1 <= width <= MAX_FIELDS or _column_number(first) > MAX_FIELDS or _column_number(last) > MAX_FIELDS:
        raise ValueError("Sheets range exceeds header limit")
    sheet_ref = f"'{sheet}'" if " " in sheet else sheet
    return f"{sheet_ref}!{first}1:{last}1", width


def _read_job(root: Path, tenant: str, job_name: str):
    if not root.is_absolute() or root.is_symlink() or not TENANT.fullmatch(tenant):
        raise ValueError("Invalid root or tenant")
    root = root.resolve(strict=True)
    pipeline = root / "tenants" / tenant / "pipelines"
    if any(part.is_symlink() for part in (root / "tenants", root / "tenants" / tenant, pipeline)):
        raise ValueError("Tenant path is not trusted")
    assignments = _assignments(_static_file(pipeline / "jobs.py"))
    jobs = assignments.get("JOBS")
    if not isinstance(jobs, (ast.List, ast.Tuple)) or len(jobs.elts) > 500:
        raise ValueError("Unsupported job configuration")
    names: dict[str, object] = {}
    for name, value in assignments.items():
        if name != "JOBS":
            try:
                names[name] = _literal(value, names)
            except PreviewError:
                continue
    matches = [_constructor(node, "Job", names) for node in jobs.elts
               if isinstance(node, ast.Call) and any(key.arg == "name" and isinstance(key.value, ast.Constant)
                                                     and key.value.value == job_name for key in node.keywords)]
    if len(matches) != 1 or getattr(matches[0], "type", None) != "google_sheets":
        raise ValueError("Sheets job unavailable")
    return matches[0]


def _mapping_source_fields(root: Path, tenant: str, map_id: object) -> list[str] | None:
    if not isinstance(map_id, str):
        return None
    try:
        assignments = _assignments(_static_file(root / "tenants" / tenant / "pipelines" / "mappings.py"))
        mappings = assignments.get("MAPPINGS")
        if not isinstance(mappings, ast.Dict) or len(mappings.keys) > 500:
            return None
        found = [_constructor(value, "MappingSpec", {}) for key, value in zip(mappings.keys, mappings.values)
                 if isinstance(key, ast.Constant) and key.value == map_id]
        if len(found) != 1 or not isinstance(getattr(found[0], "src_to_tgt", None), dict):
            return None
        fields = list(found[0].src_to_tgt)
        if not fields or len(fields) > MAX_FIELDS or any(not isinstance(field, str) or not FIELD.fullmatch(field) or LONG_TOKEN.search(field) for field in fields):
            return None
        return fields
    except (PreviewError, ValueError, SyntaxError, OSError):
        return None


def _credential_info(root: Path, reference: str) -> dict:
    if reference != ".secrets/google_credentials.json":
        raise ValueError("Credential reference denied")
    secret_dir = root / ".secrets"
    path = secret_dir / "google_credentials.json"
    if secret_dir.is_symlink() or path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_CREDENTIAL_BYTES:
        raise ValueError("Service account unavailable")
    try:
        info = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise ValueError("Service account unavailable") from exc
    if (not isinstance(info, dict) or info.get("type") != "service_account"
            or info.get("token_uri") != "https://oauth2.googleapis.com/token"
            or not isinstance(info.get("client_email"), str) or not info["client_email"].endswith(".iam.gserviceaccount.com")
            or not isinstance(info.get("private_key"), str) or not info["private_key"]):
        raise ValueError("Service account unavailable")
    return info


def _values_url(spreadsheet_id: str, cell_range: str, value_render_option: str) -> str:
    if value_render_option not in {"FORMULA", "FORMATTED_VALUE"}:
        raise ValueError("Unsupported Sheets value render option")
    return ("https://sheets.googleapis.com/v4/spreadsheets/" + quote(spreadsheet_id, safe="")
            + "/values/" + quote(cell_range, safe="")
            + "?majorDimension=ROWS&valueRenderOption=" + value_render_option)


def _google_fetch(spreadsheet_id: str, header_range: str, credential_info: dict,
                  *, value_render_option: str = "FORMULA") -> dict:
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
        credentials = service_account.Credentials.from_service_account_info(credential_info, scopes=[SCOPE])
        credentials.refresh(Request(session=session))
        url = _values_url(spreadsheet_id, header_range, value_render_option)
        response = session.get(url, headers={"Authorization": "Bearer " + credentials.token}, timeout=(5, 10), stream=True)
        try:
            if response.status_code != 200 or not response.headers.get("content-type", "").lower().startswith("application/json"):
                raise ValueError("Sheets response unavailable")
            length = response.headers.get("content-length")
            if length is not None and (not length.isdecimal() or int(length) > MAX_BODY_BYTES):
                raise ValueError("Sheets response exceeds limit")
            chunks, size = [], 0
            for chunk in response.iter_content(4096):
                size += len(chunk)
                if size > MAX_BODY_BYTES:
                    raise ValueError("Sheets response exceeds limit")
                chunks.append(chunk)
            return json.loads(b"".join(chunks).decode("utf-8"))
        finally:
            response.close()
    finally:
        session.close()


def read_header(root: Path, tenant: str, source_name: str, allowlist: dict[tuple[str, str], dict[str, str]],
                *, fetcher: Callable[[str, str, dict], dict] = _google_fetch,
                captured_at: str | None = None) -> dict:
    if not isinstance(source_name, str) or not NAME.fullmatch(source_name):
        raise ValueError("Invalid source name")
    entry = allowlist.get((tenant, source_name))
    if entry is None:
        raise ValueError("Sheets source outside allowlist")
    job = _read_job(root, tenant, entry["jobName"])
    if (getattr(job, "spreadsheet_id", None) != entry["spreadsheetId"]
            or getattr(job, "sheet_range", None) != entry["sheetRange"]
            or not isinstance(getattr(job, "auth", None), dict)
            or job.auth != {"kind": "service_account", "credentials_path": entry["credentialRef"]}):
        raise ValueError("Sheets job differs from allowlist")
    header_range, width = first_row_range(entry["sheetRange"])
    credential_info = _credential_info(root.resolve(), entry["credentialRef"])
    result = fetcher(entry["spreadsheetId"], header_range, credential_info)
    if not isinstance(result, dict) or not isinstance(result.get("values"), list) or len(result["values"]) != 1:
        raise ValueError("Sheets header unavailable")
    rows = result["values"]
    if not isinstance(rows[0], list) or not 1 <= len(rows[0]) <= width:
        raise ValueError("Invalid Sheets header")
    fields = [value.strip() if isinstance(value, str) else None for value in rows[0]]
    if any(value is None or value.startswith("=") or not FIELD.fullmatch(value) or LONG_TOKEN.search(value) for value in fields) or len({value.casefold() for value in fields}) != len(fields):
        raise ValueError("Invalid Sheets header fields")
    mapping_fields = _mapping_source_fields(root.resolve(), tenant, getattr(job, "map_id", None))
    actual = {value.casefold() for value in fields}
    return {"schemaVersion": 1, "tenantId": tenant, "sourceName": source_name, "sourceType": "google_sheets",
            "evidence": "sheets_header", "capturedAt": captured_at or datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "fields": fields, "missingSource": [value for value in mapping_fields if value.casefold() not in actual] if mapping_fields is not None else [],
            "mappingState": "observed" if mapping_fields is not None else "unverified", "complete": False}


def main() -> int:
    cli = argparse.ArgumentParser(description="Read only the first row of an allowlisted Google Sheet")
    cli.add_argument("--root", type=Path, required=True)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--source", required=True)
    cli.add_argument("--connect", action="store_true", help="Explicit opt-in to contact Google")
    args = cli.parse_args()
    if not args.connect:
        cli.error("--connect is required")
    with open(os.devnull, "w", encoding="utf-8") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        try:
            allowed = parse_allowlist(os.environ.get("PIPELINE_LOCAL_SHEETS_ALLOWLIST", ""))
            output = read_header(args.root, args.tenant, args.source, allowed)
        except Exception:
            output = {"status": "error", "errorCode": "SHEETS_HEADER_UNAVAILABLE"}
    print(json.dumps(output, ensure_ascii=False, separators=(",", ":")))
    return 0 if "status" not in output else 2


if __name__ == "__main__":
    raise SystemExit(main())
