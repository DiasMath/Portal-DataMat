"""Bounded in-memory Google Sheets extract/transform preview.

Fetches only header + up to 20 cells rows from an allowlisted static job.
The tenant jobs.py/mappings.py files are parsed as AST, never imported.
No CSV, ETL load, procedure, gateway, or database connection is used.
"""
from __future__ import annotations

import argparse
import ast
import contextlib
import json
import os
from pathlib import Path
import re
import time
from typing import Callable

from local_api_preview import PreviewError, _assignments, _constructor, _sample, _static_file
from local_sheets_header import (_credential_info, _google_fetch, _read_job, first_row_range,
                                 parse_allowlist, LONG_TOKEN)


MAX_ROWS = 20
MAX_COLUMNS = 50
MAX_CELL_CHARS = 1024
HEADER = re.compile(r"[\w][\w ./-]{0,119}\Z", re.UNICODE)


def _mapping(root: Path, tenant: str, map_id: object):
    if not isinstance(map_id, str):
        raise ValueError("Mapping unavailable")
    assignments = _assignments(_static_file(root / "tenants" / tenant / "pipelines" / "mappings.py"))
    mappings = assignments.get("MAPPINGS")
    if not isinstance(mappings, ast.Dict) or len(mappings.keys) > 500:
        raise ValueError("Mapping unavailable")
    found = [_constructor(value, "MappingSpec", {}) for key, value in zip(mappings.keys, mappings.values)
             if isinstance(key, ast.Constant) and key.value == map_id]
    if len(found) != 1 or not isinstance(getattr(found[0], "src_to_tgt", None), dict):
        raise ValueError("Mapping unavailable")
    pairs = found[0].src_to_tgt
    if not 1 <= len(pairs) <= MAX_COLUMNS or any(not isinstance(source, str) or not HEADER.fullmatch(source)
                                                 or not isinstance(target, str) or not HEADER.fullmatch(target)
                                                 or LONG_TOKEN.search(source) or LONG_TOKEN.search(target)
                                                 for source, target in pairs.items()):
        raise ValueError("Mapping unavailable")
    return found[0]


def _preview_ranges(allowed_range: str, rows: int) -> tuple[str, str, int]:
    header_range, width = first_row_range(allowed_range)
    sheet, columns = header_range.rsplit("!", 1)
    match = re.fullmatch(r"([A-Z]{1,2})1:([A-Z]{1,2})1", columns)
    if not match:
        raise ValueError("Invalid header range")
    first, last = match.groups()
    return header_range, f"{sheet}!{first}2:{last}{rows + 1}", width


def _header_values(payload: object, width: int) -> list[str]:
    if (not isinstance(payload, dict) or not isinstance(payload.get("values"), list)
            or len(payload["values"]) != 1 or not isinstance(payload["values"][0], list)):
        raise ValueError("Sheets header unavailable")
    header = payload["values"][0]
    if not 1 <= len(header) <= width or len(header) > MAX_COLUMNS or any(not isinstance(name, str) or not name.strip()
                  or name.strip().startswith("=") or not HEADER.fullmatch(name.strip()) or LONG_TOKEN.search(name)
                  for name in header):
        raise ValueError("Invalid Sheets header")
    labels = [name.strip() for name in header]
    if len({name.casefold() for name in labels}) != len(labels):
        raise ValueError("Duplicate Sheets header")
    return labels


def _data_values(payload: object, labels: list[str], max_rows: int) -> tuple[list[list[object]], bool]:
    if not isinstance(payload, dict):
        raise ValueError("Sheets sample unavailable")
    values = payload.get("values", [])
    if not isinstance(values, list) or len(values) > max_rows:
        raise ValueError("Sheets sample unavailable")
    data: list[list[object]] = []
    for row in values:
        if not isinstance(row, list) or len(row) > len(labels):
            raise ValueError("Invalid Sheets row")
        if any(not isinstance(cell, (str, int, float, bool)) or isinstance(cell, str) and len(cell) > MAX_CELL_CHARS for cell in row):
            raise ValueError("Invalid Sheets cell")
        data.append(row + [None] * (len(labels) - len(row)))
    return data, len(data) >= max_rows


def _map_in_memory(root: Path, job, mapping, fields: list[str], values: list[list[object]]):
    import pandas as pd
    del root, job  # No tenant module or DataMat import is needed for simple mapping.
    if set(vars(mapping)) - {"src_to_tgt", "key_cols"}:
        raise PreviewError("MAPPING_UNSUPPORTED")
    pairs = mapping.src_to_tgt
    keys = getattr(mapping, "key_cols", [])
    if (not isinstance(keys, list) or any(not isinstance(key, str) or key not in pairs.values() for key in keys)
            or len(set(keys)) != len(keys)):
        raise PreviewError("MAPPING_UNSUPPORTED")
    frame = pd.DataFrame(values, columns=fields)
    if frame.empty:
        return pd.DataFrame(columns=list(pairs.values()))
    mapped = frame[list(pairs)].copy().rename(columns=pairs)
    for column in mapped.select_dtypes(include=["object", "string"]).columns:
        mapped[column] = mapped[column].astype(str).str.strip().replace({"nan": None, "None": None, "<NA>": None})
    if keys:
        mapped = mapped.drop_duplicates(subset=keys, keep="last").reset_index(drop=True)
        if mapped[keys].isna().any().any():
            raise PreviewError("MAPPING_VALIDATION_FAILED")
    return mapped


def run_preview(root: Path, tenant: str, source_name: str, rows: int,
                allowed: dict[tuple[str, str], dict[str, str]], *,
                fetcher: Callable = _google_fetch,
                transformer: Callable | None = None,
                clock: Callable[[], float] = time.monotonic) -> dict:
    if type(rows) is not int or not 1 <= rows <= MAX_ROWS:
        raise ValueError("Invalid row limit")
    entry = allowed.get((tenant, source_name))
    if entry is None:
        raise ValueError("Sheets source outside allowlist")
    t0 = clock()
    job = _read_job(root, tenant, entry["jobName"])
    if (getattr(job, "spreadsheet_id", None) != entry["spreadsheetId"]
            or getattr(job, "sheet_range", None) != entry["sheetRange"]
            or getattr(job, "auth", None) != {"kind": "service_account", "credentials_path": entry["credentialRef"]}):
        raise ValueError("Sheets job differs from allowlist")
    mapping = _mapping(root.resolve(), tenant, getattr(job, "map_id", None))
    header_range, data_range, width = _preview_ranges(entry["sheetRange"], rows)
    credentials = _credential_info(root.resolve(), entry["credentialRef"])
    fetch_started = clock()
    header_payload = fetcher(entry["spreadsheetId"], header_range, credentials)
    fields = _header_values(header_payload, width)
    expected = list(mapping.src_to_tgt)
    missing = [field for field in expected if field not in fields]
    if missing:
        raise PreviewError("MAPPING_SOURCE_MISSING")
    formula_payload = fetcher(entry["spreadsheetId"], data_range, credentials)
    formula_values, _ = _data_values(formula_payload, fields, rows)
    if any(isinstance(cell, str) and cell.lstrip().startswith("=") for row in formula_values for cell in row):
        raise PreviewError("FORMULA_DATA_UNSUPPORTED")
    payload = fetcher(entry["spreadsheetId"], data_range, credentials, value_render_option="FORMATTED_VALUE")
    fetch_ms = round((clock() - fetch_started) * 1000)
    values, reached_limit = _data_values(payload, fields, rows)
    if len(values) != len(formula_values):
        raise PreviewError("SHEETS_CHANGED_DURING_PREVIEW")
    # The default path maps a DataFrame only from static MappingSpec fields.
    # Unknown validation/hooks are rejected; no _PY module is imported.
    mapping_started = clock()
    normalized = (transformer or _map_in_memory)(root, job, mapping, fields, values)
    mapping_ms = round((clock() - mapping_started) * 1000)
    nullable_targets = [str(column) for column in normalized.columns if normalized[column].isna().any()]
    columns, sample, _ = _sample(normalized, rows)
    return {"status": "ok", "sourceName": source_name, "sourceType": "google_sheets",
            "columns": columns, "rows": sample, "rowCount": len(sample), "truncated": reached_limit,
            "timingsMs": {"total": round((clock() - t0) * 1000), "fetch": fetch_ms, "mapping": mapping_ms},
            "sourcePrevalidation": {"state": "observed", "sourceFields": fields,
                                    "missingSource": [], "nullableTargets": nullable_targets}}


def main() -> int:
    cli = argparse.ArgumentParser(description="Bounded in-memory Google Sheets preview")
    cli.add_argument("--root", type=Path, required=True)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--source", required=True)
    cli.add_argument("--rows", type=int, required=True)
    cli.add_argument("--connect", action="store_true")
    args = cli.parse_args()
    if not args.connect:
        cli.error("--connect is required")
    with open(os.devnull, "w", encoding="utf-8") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        try:
            allowlist = parse_allowlist(os.environ.get("PIPELINE_LOCAL_SHEETS_ALLOWLIST", ""))
            output = run_preview(args.root, args.tenant, args.source, args.rows, allowlist)
        except PreviewError as exc:
            output = {"status": "error", "errorCode": exc.code}
        except Exception:
            output = {"status": "error", "errorCode": "SHEETS_PREVIEW_UNAVAILABLE"}
    print(json.dumps(output, ensure_ascii=False, separators=(",", ":")))
    return 0 if output["status"] == "ok" else 2


if __name__ == "__main__":
    raise SystemExit(main())
