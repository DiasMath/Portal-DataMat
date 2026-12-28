"""Read bounded source headers without executing ETL or reading data rows.

Google functions accept injected read-only API fetchers. They never request a
whole Drive binary or a Sheets range beyond the declared header row.
"""

from __future__ import annotations

import csv
import argparse
from datetime import datetime, timezone
import json
import os
import re
from pathlib import Path
from typing import Callable

MAX_HEADER_BYTES = 64 * 1024
MAX_FIELDS = 100
FIELD = re.compile(r"[^\W][\w ./-]{0,119}\Z", re.UNICODE)
LONG_TOKEN = re.compile(r"[A-Za-z0-9_-]{48,}")
SHEET_RANGE = re.compile(r"(?P<sheet>'[^']{1,100}'|[^'!]{1,100})!(?P<start>[A-Z]{1,3})(?::(?P<end>[A-Z]{1,3}))?\Z")
DRIVE_ID = re.compile(r"[A-Za-z0-9_-]{8,128}\Z")


class HeaderUnavailable(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _names(values: object) -> list[str]:
    if not isinstance(values, list) or not 1 <= len(values) <= MAX_FIELDS:
        raise HeaderUnavailable("INVALID_HEADER")
    found: list[str] = []
    seen: set[str] = set()
    for item in values:
        if (not isinstance(item, str) or not item.strip() or not FIELD.fullmatch(item)
                or LONG_TOKEN.search(item)):
            raise HeaderUnavailable("INVALID_HEADER")
        key = item.casefold()
        if key in seen:
            raise HeaderUnavailable("DUPLICATE_HEADER")
        found.append(item)
        seen.add(key)
    return found


def _safe_file(path: Path, root: Path) -> Path:
    if not path.is_absolute() or not root.is_absolute() or root.is_symlink():
        raise HeaderUnavailable("PATH_DENIED")
    try:
        canonical_root = root.resolve(strict=True)
        canonical_path = path.resolve(strict=True)
    except OSError as exc:
        raise HeaderUnavailable("PATH_DENIED") from exc
    if not canonical_path.is_relative_to(canonical_root) or canonical_path.suffix.lower() not in {".csv", ".txt"}:
        raise HeaderUnavailable("PATH_DENIED")
    current = path
    while current != canonical_root and current != current.parent:
        if current.is_symlink():
            raise HeaderUnavailable("PATH_DENIED")
        current = current.parent
    if not canonical_path.is_file():
        raise HeaderUnavailable("PATH_DENIED")
    return canonical_path


def csv_header(path: Path, root: Path, delimiter: str = ";") -> list[str]:
    """Read only the first physical CSV line; multi-line header cells fail closed."""
    if delimiter not in {",", ";", "\t", "|"}:
        raise HeaderUnavailable("INVALID_DELIMITER")
    safe = _safe_file(path, root)
    with safe.open("rb", buffering=0) as source:
        line = source.readline(MAX_HEADER_BYTES + 1)
    if not line or len(line) > MAX_HEADER_BYTES:
        raise HeaderUnavailable("HEADER_TOO_LARGE")
    try:
        parsed = next(csv.reader([line.decode("utf-8-sig")], delimiter=delimiter, strict=True))
    except (UnicodeError, csv.Error, StopIteration) as exc:
        raise HeaderUnavailable("INVALID_HEADER") from exc
    return _names(parsed)


def header_only_range(configured_range: str) -> str:
    """Reduce a configured column range to row one before any Sheets call."""
    if not isinstance(configured_range, str):
        raise HeaderUnavailable("INVALID_RANGE")
    match = SHEET_RANGE.fullmatch(configured_range)
    if not match:
        raise HeaderUnavailable("INVALID_RANGE")
    first, last = match.group("start"), match.group("end") or match.group("start")
    return f"{match.group('sheet')}!{first}1:{last}1"


def sheets_header(spreadsheet_id: str, configured_range: str,
                  fetch_values: Callable[[str, str], object]) -> list[str]:
    if not isinstance(spreadsheet_id, str) or not DRIVE_ID.fullmatch(spreadsheet_id):
        raise HeaderUnavailable("INVALID_SOURCE_ID")
    header_range = header_only_range(configured_range)
    try:
        rows = fetch_values(spreadsheet_id, header_range)
    except Exception as exc:
        raise HeaderUnavailable("SOURCE_UNAVAILABLE") from exc
    if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], list):
        raise HeaderUnavailable("INVALID_HEADER")
    return _names(rows[0])


def drive_native_sheet_header(file_id: str, configured_range: str,
                              fetch_metadata: Callable[[str], object],
                              fetch_values: Callable[[str, str], object]) -> list[str]:
    """Inspect Drive metadata; only native Google Sheets can be queried by row."""
    if not isinstance(file_id, str) or not DRIVE_ID.fullmatch(file_id):
        raise HeaderUnavailable("INVALID_SOURCE_ID")
    try:
        metadata = fetch_metadata(file_id)
    except Exception as exc:
        raise HeaderUnavailable("SOURCE_UNAVAILABLE") from exc
    if not isinstance(metadata, dict) or metadata.get("id") != file_id:
        raise HeaderUnavailable("SOURCE_UNAVAILABLE")
    if metadata.get("mimeType") != "application/vnd.google-apps.spreadsheet":
        raise HeaderUnavailable("DRIVE_BINARY_HEADER_UNAVAILABLE")
    return sheets_header(file_id, configured_range, fetch_values)


def local_file_observation(root: Path, relative_path: str, tenant_id: str,
                           source_name: str, delimiter: str = ";") -> dict:
    if (not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", tenant_id)
            or not re.fullmatch(r"[\w .-]{1,100}", source_name, re.UNICODE)
            or not source_name.strip() or source_name != source_name.strip()
            or LONG_TOKEN.search(source_name)
            or not isinstance(relative_path, str) or len(relative_path) > 240
            or Path(relative_path).is_absolute() or not relative_path.strip()):
        raise HeaderUnavailable("INVALID_REQUEST")
    path = root / relative_path
    fields = csv_header(path, root, delimiter)
    return {"schemaVersion": 1, "tenantId": tenant_id, "sourceName": source_name,
            "sourceType": "file", "evidence": "file_header",
            "capturedAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "fields": fields, "complete": False}


def main() -> None:
    parser = argparse.ArgumentParser(description="Read one local CSV/TXT header only")
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--relative-path", required=True)
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--source-name", required=True)
    parser.add_argument("--delimiter", default=";")
    args = parser.parse_args()
    try:
        observation = local_file_observation(args.root, args.relative_path, args.tenant,
                                             args.source_name, args.delimiter)
        output = {"status": "ok", "observation": observation}
    except HeaderUnavailable as exc:
        output = {"status": "error", "errorCode": exc.code}
    except Exception:
        output = {"status": "error", "errorCode": "SOURCE_UNAVAILABLE"}
    print(json.dumps(output, ensure_ascii=True, separators=(",", ":")))


if __name__ == "__main__":
    main()
