"""Static, read-only inventory of a tenant's jobs.py and mappings.py."""

from __future__ import annotations

import argparse
import ast
import json
import os
import re
import unicodedata
from pathlib import Path

from command_plan import TENANT_ID
from reconcile import _write_atomic
from inventory_sender import send_inventory


MAX_FILE_BYTES = 512 * 1024
MAX_ITEMS = 500
MAX_FIELDS = 500
SAFE_IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,127}\Z")
SENSITIVE = re.compile(r"password|passwd|secret|token|credential|api_?key|auth", re.I)
JOB_FIELDS = {"name", "type", "map_id", "table"}


def _safe_name(value: str) -> bool:
    if not 1 <= len(value) <= 100:
        return False
    normalized = unicodedata.normalize("NFC", value)
    return all(char in " _.-" or unicodedata.category(char)[0] in {"L", "N"} for char in normalized)


def _assignment(tree: ast.Module, name: str) -> ast.AST:
    matches = []
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(isinstance(target, ast.Name) and target.id == name for target in node.targets):
            matches.append(node.value)
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.target.id == name:
            matches.append(node.value)
    if len(matches) != 1:
        raise ValueError("Expected one static tenant collection")
    return matches[0]


def _literal(node: ast.AST, *, identifier: bool = False) -> str | None:
    if not isinstance(node, ast.Constant) or not isinstance(node.value, str):
        return None
    value = node.value
    if not (SAFE_IDENTIFIER.fullmatch(value) if identifier else _safe_name(value)) or SENSITIVE.search(value):
        return None
    return value


def _job_type(node: ast.AST) -> str | None:
    if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id in {"JobType", "JobKind"}:
        return _literal(ast.Constant(node.attr), identifier=True)
    return _literal(node, identifier=True)


def _call_keywords(node: ast.AST, expected: str) -> dict[str, ast.AST] | None:
    if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Name) or node.func.id != expected:
        return None
    if any(keyword.arg is None for keyword in node.keywords):
        return None
    return {keyword.arg: keyword.value for keyword in node.keywords}


def _tree(path: Path) -> ast.Module:
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_FILE_BYTES:
        raise ValueError("Tenant source is missing, linked or too large")
    return ast.parse(path.read_text(encoding="utf-8-sig"), filename=path.name)


def build_inventory(py_root: Path, tenant: str) -> dict:
    """Never imports, evaluates, or executes tenant code."""
    if not TENANT_ID.fullmatch(tenant):
        raise ValueError("Invalid tenant")
    root = py_root.resolve(strict=True)
    pipeline = root / "tenants" / tenant / "pipelines"
    if any(path.is_symlink() for path in (root / "tenants", root / "tenants" / tenant, pipeline)):
        raise ValueError("Tenant path must not be linked")
    jobs_node = _assignment(_tree(pipeline / "jobs.py"), "JOBS")
    mappings_node = _assignment(_tree(pipeline / "mappings.py"), "MAPPINGS")
    if not isinstance(jobs_node, (ast.List, ast.Tuple)) or not isinstance(mappings_node, ast.Dict):
        raise ValueError("Unsupported tenant collection shape")
    if len(jobs_node.elts) > MAX_ITEMS or len(mappings_node.keys) > MAX_ITEMS:
        raise ValueError("Tenant collection exceeds item limit")
    jobs = []
    for node in jobs_node.elts:
        keywords = _call_keywords(node, "Job")
        if keywords is None:
            jobs.append({"available": False})
            continue
        record = {"available": True}
        for field in JOB_FIELDS:
            value = keywords.get(field)
            if value is None:
                record[field] = None
            elif field == "type":
                record[field] = _job_type(value)
            else:
                record[field] = _literal(value, identifier=field in {"map_id", "table"})
        record["dynamicFields"] = sorted(field for field in JOB_FIELDS if field in keywords and record[field] is None)
        if record["dynamicFields"]:
            record["available"] = False
        jobs.append(record)
    mappings = []
    for key, node in zip(mappings_node.keys, mappings_node.values):
        map_id = _literal(key, identifier=True) if key is not None else None
        keywords = _call_keywords(node, "MappingSpec")
        targets: list[str] = []
        available = bool(map_id and keywords is not None)
        if keywords is not None:
            mapping = keywords.get("src_to_tgt")
            if isinstance(mapping, ast.Dict) and len(mapping.values) <= MAX_FIELDS:
                parsed = [_literal(value, identifier=True) for value in mapping.values]
                targets = sorted({target for target in parsed if target})
                if any(target is None for target in parsed):
                    available = False
            else:
                available = False
        mappings.append({"id": map_id, "available": available, "targetFields": targets})
    return {"schemaVersion": 1, "tenantId": tenant, "jobs": jobs, "mappings": mappings,
            "counts": {"jobs": len(jobs), "mappings": len(mappings),
                       "unavailableJobs": sum(not job["available"] for job in jobs),
                       "unavailableMappings": sum(not mapping["available"] for mapping in mappings)}}


def main() -> None:
    cli = argparse.ArgumentParser(description="Static tenant inventory without executing _PY")
    cli.add_argument("--py-root", required=True, type=Path)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--out", type=Path, help="Optional local JSON outside _PY")
    cli.add_argument("--send", action="store_true", help="Explicitly send sanitized metadata to Portal")
    cli.add_argument("--endpoint", help="Exact Portal inventory endpoint; required with --send")
    cli.add_argument("--allow-local-http", action="store_true", help="Only loopback for local tests")
    args = cli.parse_args()
    try:
        result = build_inventory(args.py_root, args.tenant)
        if args.out is not None:
            if args.out.resolve().is_relative_to(args.py_root.resolve(strict=True)):
                raise ValueError("Inventory output must stay outside the source checkout")
            _write_atomic(args.out, result)
        if args.send:
            if not args.endpoint:
                raise ValueError("Inventory endpoint required")
            send_inventory(result, args.endpoint, os.environ.get("PIPELINE_INVENTORY_AGENT_KEY", ""),
                           allow_local_http=args.allow_local_http)
    except Exception:
        cli.exit(2, "Tenant inventory unavailable; inspect source structure locally.\n")
    print(json.dumps({"schemaVersion": 1, "counts": result["counts"]}, separators=(",", ":")))


if __name__ == "__main__":
    main()
