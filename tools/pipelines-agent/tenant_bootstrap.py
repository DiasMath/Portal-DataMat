"""Build a non-executable Portal draft manifest from a tenant's Python source.

The extractor never imports tenant modules, reads credentials, or writes to _PY.
It deliberately replaces endpoint paths and runtime values with references.
"""

from __future__ import annotations

import argparse
import ast
import hashlib
import json
import re
from pathlib import Path
from typing import Any

from inventory import _assignment, _call_keywords, _tree


SAFE = re.compile(r"[\w .-]{1,120}\Z", re.UNICODE)
SAFE_PARAM = re.compile(r"(?:[\w .-]{1,120}|[\w .-]{1,118}\[\])\Z", re.UNICODE)
TENANT = re.compile(r"[A-Za-z0-9_-]{1,64}\Z")
SENSITIVE = re.compile(r"secret|token|password|passwd|credential|api_?key|bearer|authorization", re.I)


def _constant(node: ast.AST | None, kind: type = str) -> Any | None:
    if isinstance(node, ast.Constant) and type(node.value) is kind:
        return node.value
    return None


def _label(node: ast.AST | None) -> str | None:
    value = _constant(node)
    return value if isinstance(value, str) and SAFE.fullmatch(value) and not SENSITIVE.search(value) else None


def _name(node: ast.AST | None) -> str | None:
    return node.id if isinstance(node, ast.Name) and SAFE.fullmatch(node.id) and not SENSITIVE.search(node.id) else None


def _dict(node: ast.AST | None) -> dict[str, ast.AST]:
    if not isinstance(node, ast.Dict):
        return {}
    result: dict[str, ast.AST] = {}
    for key, value in zip(node.keys, node.values):
        if isinstance(key, ast.Constant) and isinstance(key.value, str):
            result[key.value] = value
    return result


def _list(node: ast.AST | None) -> list[ast.AST]:
    return node.elts if isinstance(node, (ast.List, ast.Tuple)) else []


def _ref(prefix: str, node: ast.AST | None) -> str:
    """A stable, non-reversible reference; never include the original value."""
    content = ast.dump(node, include_attributes=False) if node is not None else "missing"
    digest = hashlib.sha256(content.encode()).hexdigest()[:12]
    return f"{prefix}_{digest}"


def _literal_pair_fields(node: ast.AST | None) -> list[dict[str, str]]:
    if not isinstance(node, ast.Dict):
        return []
    pairs: list[dict[str, str]] = []
    for source, target in zip(node.keys, node.values):
        a, b = _label(source), _label(target)
        if a and b:
            pairs.append({"source": a, "target": b})
    return pairs


def _alias_list(node: ast.AST | None) -> list[str]:
    return [value for child in _list(node) if (value := _label(child))]


def _add_int(source: dict[str, ast.AST], original: str, target: dict[str, Any], renamed: str | None = None) -> None:
    value = _constant(source.get(original), int)
    if value is not None:
        target[renamed or original] = value


def _add_bool(source: dict[str, ast.AST], original: str, target: dict[str, Any], renamed: str | None = None) -> None:
    value = _constant(source.get(original), bool)
    if value is not None:
        target[renamed or original] = value


def _add_label(source: dict[str, ast.AST], original: str, target: dict[str, Any], renamed: str | None = None) -> None:
    value = _label(source.get(original))
    if value is not None:
        target[renamed or original] = value


def _mapping(map_id: str, keywords: dict[str, ast.AST], gaps: list[dict[str, str]]) -> dict[str, Any]:
    fields = _literal_pair_fields(keywords.get("src_to_tgt"))
    raw = keywords.get("src_to_tgt")
    if not isinstance(raw, ast.Dict) or len(fields) != len(raw.keys):
        gaps.append({"kind": "mapping", "name": map_id, "field": "fields", "reason": "non-literal field omitted"})
    config: dict[str, Any] = {"fields": fields}
    for source, target in (("key_cols", "keyCols"), ("compare_cols", "compareCols"), ("meta_cols", "metaCols")):
        if source in keywords:
            config[target] = _alias_list(keywords[source])
    for source, target in (("record_path", "recordPathRef"), ("meta_prefix", "metaPrefix"), ("date_col", "dateCol"), ("line_number_column", "lineNumberColumn"), ("line_number_parent_col", "lineNumberParentCol")):
        _add_label(keywords, source, config, target)
    _add_int(keywords, "line_number_start", config, "lineNumberStart")
    if "inherit_from_parent" in keywords:
        config["inheritFromParent"] = _literal_pair_fields(keywords["inherit_from_parent"])
    if "validation_rules" in keywords:
        rules = []
        for field, value in _dict(keywords["validation_rules"]).items():
            if not SAFE.fullmatch(field):
                continue
            raw_rule = _dict(value)
            rule: dict[str, Any] = {"field": field}
            _add_bool(raw_rule, "nullable", rule)
            _add_bool(raw_rule, "unique", rule)
            rules.append(rule)
        config["validationRules"] = rules
    return {"kind": "mapping", "name": map_id, "config": config}


def _job(keywords: dict[str, ast.AST], gaps: list[dict[str, str]], paging_defs: dict[str, dict[str, Any]], auth_kinds: dict[str, str]) -> list[dict[str, Any]]:
    name = _label(keywords.get("name"))
    map_id = _label(keywords.get("map_id"))
    table = _label(keywords.get("table"))
    job_type = _label(keywords.get("type"))
    if not name or not map_id or not table or job_type not in {"api", "google_sheets", "file", "db", "google_drive"}:
        raise ValueError("Job has unsupported static identifiers")
    source_name = f"Fonte {name}"
    auth_ref = _name(keywords.get("auth"))
    source: dict[str, Any] = {"type": job_type, "connectionRef": auth_ref or "CONNECTION_PENDING", "objectRef": table}
    if auth_ref:
        source["authRef"] = auth_ref
        if auth_ref in auth_kinds:
            source["authKind"] = auth_kinds[auth_ref]
    for original, target in (("spreadsheet_id", "spreadsheetRef"), ("sheet_range", "sheetRangeRef"), ("destination_path", "destinationRef")):
        if original in keywords:
            source[target] = _ref(target.upper(), keywords[original])
            gaps.append({"kind": "source", "name": source_name, "field": target, "reason": "runtime value replaced by reference"})
    if job_type == "api":
        gaps.append({"kind": "source", "name": source_name, "field": "baseUrlEnvRef", "reason": "base URL reference requires runtime review"})
    config: dict[str, Any] = {
        "mode": "incremental" if _constant(_dict(keywords.get("incremental_config")).get("enabled"), bool) is True else "full",
        "sourceRef": source_name,
        "mappingRef": map_id,
        "stgTable": table,
        "jobType": job_type,
        "table": table,
    }
    _add_label(keywords, "db_name", config, "dbNameRef")
    api: dict[str, Any] = {}
    if "endpoint" in keywords:
        api["endpointRef"] = _ref("ENDPOINT", keywords["endpoint"])
        gaps.append({"kind": "job", "name": name, "field": "api.endpointRef", "reason": "endpoint path replaced by reference"})
    if "paging" in keywords:
        paging_ref = _name(keywords["paging"])
        if paging_ref and paging_ref in paging_defs:
            api["paging"] = paging_defs[paging_ref]
        else:
            gaps.append({"kind": "job", "name": name, "field": "api.paging", "reason": "paging object requires runtime review"})
    for original, target in (("data_path", "dataPathRef"), ("detail_data_path", "detailDataPathRef"), ("enrichment_strategy", "enrichmentStrategy")):
        _add_label(keywords, original, api, target)
    for original, target in (("enrich_by_id", "enrichById"),):
        _add_bool(keywords, original, api, target)
    for original, target in (("requests_per_minute", "requestsPerMinute"), ("enrichment_requests_per_minute", "enrichmentRequestsPerMinute"), ("delay_between_pages_ms", "delayBetweenPagesMs"), ("max_passes", "maxPasses")):
        _add_int(keywords, original, api, target)
    for original, target in (("params", "paramRefs"), ("param_matrix", "paramMatrixRefs")):
        if original in keywords:
            refs: list[str] = []
            for field in _dict(keywords[original]):
                if SAFE_PARAM.fullmatch(field) and not SENSITIVE.search(field):
                    refs.append(field)
                else:
                    opaque = "PARAM_" + hashlib.sha256(field.encode("utf-8")).hexdigest()[:12]
                    refs.append(opaque)
                    gaps.append({"kind": "job", "name": name, "field": f"api.{target}.{opaque}", "reason": "parameter name requires runtime review"})
            api[target] = refs
            gaps.append({"kind": "job", "name": name, "field": f"api.{target}", "reason": "parameter values intentionally omitted"})
    if "parent_sync" in keywords:
        parent = _dict(keywords["parent_sync"])
        sync: dict[str, Any] = {"endpointRef": _ref("PARENT_ENDPOINT", parent.get("endpoint"))}
        for original, target in (("url_param_field", "urlParamField"), ("data_path", "dataPathRef"), ("param_name", "paramName"), ("inject_as", "injectAs")):
            _add_label(parent, original, sync, target)
        _add_int(parent, "chunk_size", sync, "chunkSize")
        if "urlParamField" in sync:
            api["parentSync"] = sync
        else:
            api["parentSyncRef"] = _ref("PARENT_SYNC", keywords["parent_sync"])
        gaps.append({"kind": "job", "name": name, "field": "api.parentSync.endpointRef", "reason": "parent endpoint path replaced by reference"})
    if api:
        config["api"] = api
    load: dict[str, Any] = {}
    for original, target in (("merge_mode", "mergeMode"),):
        _add_label(keywords, original, load, target)
    for original, target in (("delete_insert", "deleteInsert"), ("parallel", "parallel")):
        _add_bool(keywords, original, load, target)
    _add_int(keywords, "min_rows", load, "minRows")
    incremental = _dict(keywords.get("incremental_config"))
    if incremental:
        part: dict[str, Any] = {}
        _add_bool(incremental, "enabled", part)
        _add_int(incremental, "days_to_load", part, "daysToLoad")
        for original, target in (("date_param_start", "dateParamStart"), ("date_param_end", "dateParamEnd")):
            _add_label(incremental, original, part, target)
        if "date_format" in incremental:
            part["dateFormat"] = _ref("DATE_FORMAT", incremental["date_format"])
            gaps.append({"kind": "job", "name": name, "field": "load.incremental.dateFormat", "reason": "format replaced by reference"})
        load["incremental"] = part
    full = _dict(keywords.get("full_load_config"))
    if full:
        part = {}
        _add_int(full, "weekday", part)
        _add_bool(full, "delete_insert", part, "deleteInsert")
        years = [_constant(node, int) for node in _list(full.get("years"))]
        if years and all(year is not None for year in years):
            part["years"] = years
        for original, target in (("date_param_start", "dateParamStart"), ("date_param_end", "dateParamEnd"), ("date_filter_param", "dateFilterParam")):
            _add_label(full, original, part, target)
        for original, target in (("date_filter_value", "dateFilterValueRef"), ("date_format", "dateFormat")):
            if original in full:
                part[target] = _ref(target.upper(), full[original])
                gaps.append({"kind": "job", "name": name, "field": f"load.full.{target}", "reason": "runtime value replaced by reference"})
        load["full"] = part
    if load:
        config["load"] = load
    return [{"kind": "source", "name": source_name, "config": source}, {"kind": "job", "name": name, "config": config}]


def build_manifest(py_root: Path, tenant: str) -> dict[str, Any]:
    """Static extraction only. No configuration from this manifest is executable."""
    if not TENANT.fullmatch(tenant):
        raise ValueError("Invalid tenant ID")
    root = py_root.resolve(strict=True)
    pipeline = root / "tenants" / tenant / "pipelines"
    if any(path.is_symlink() for path in (root / "tenants", root / "tenants" / tenant, pipeline)):
        raise ValueError("Linked tenant source is not allowed")
    jobs_file, maps_file = pipeline / "jobs.py", pipeline / "mappings.py"
    jobs_tree = _tree(jobs_file)
    jobs_node = _assignment(jobs_tree, "JOBS")
    maps_node = _assignment(_tree(maps_file), "MAPPINGS")
    if not isinstance(jobs_node, (ast.List, ast.Tuple)) or not isinstance(maps_node, ast.Dict):
        raise ValueError("Unsupported tenant collection")
    if len(jobs_node.elts) > 100 or len(maps_node.keys) > 100:
        raise ValueError("Tenant collection too large")
    paging_defs: dict[str, dict[str, Any]] = {}
    auth_kinds: dict[str, str] = {}
    for node in jobs_tree.body:
        if not isinstance(node, (ast.Assign, ast.AnnAssign)):
            continue
        names = [target.id for target in node.targets if isinstance(target, ast.Name)] if isinstance(node, ast.Assign) else [node.target.id] if isinstance(node.target, ast.Name) else []
        for shared_name in names:
            raw = _dict(node.value)
            if shared_name == "PAGING":
                paging: dict[str, Any] = {}
                _add_label(raw, "mode", paging)
                _add_label(raw, "page_param", paging, "pageParam")
                _add_label(raw, "size_param", paging, "sizeParam")
                _add_int(raw, "size", paging)
                if paging.get("mode") in {"page", "offset", "cursor", "none"}:
                    paging_defs[shared_name] = paging
            elif shared_name.endswith("AUTH_CONFIG"):
                kind = _label(raw.get("kind"))
                if kind in {"none", "oauth2_generic", "oauth2_client_credentials", "api_key", "basic_auth", "service_account"}:
                    auth_kinds[shared_name] = kind
    gaps: list[dict[str, str]] = [{"kind": "tenant", "name": tenant, "field": "timezone", "reason": "America/Sao_Paulo is a bootstrap assumption; verify before use"}]
    pbi_config = root / "tenants" / tenant / "config" / "config.json"
    if pbi_config.exists():
        if pbi_config.is_symlink() or not pbi_config.is_file() or pbi_config.stat().st_size > 512 * 1024:
            raise ValueError("Unsupported Power BI configuration file")
        pbi_data = json.loads(pbi_config.read_text(encoding="utf-8-sig"))
        if not isinstance(pbi_data, dict):
            raise ValueError("Unsupported Power BI configuration shape")
        for key, value in pbi_data.items():
            if not isinstance(key, str) or not SAFE.fullmatch(key):
                continue
            gaps.append({"kind": "tenant", "name": tenant, "field": f"pbiConfig.{key}", "reason": "Power BI configuration is separate from ETL drafts"})
            if key == "parametros" and isinstance(value, dict):
                for nested in value:
                    if isinstance(nested, str) and SAFE.fullmatch(nested):
                        gaps.append({"kind": "tenant", "name": tenant, "field": f"pbiConfig.parametros.{nested}", "reason": "Power BI parameter value is intentionally excluded"})
    items: list[dict[str, Any]] = [{"kind": "tenant", "name": tenant, "config": {"displayName": tenant, "timezone": "America/Sao_Paulo", "databaseRef": "DB_STG_NAME"}}]
    for key, call in zip(maps_node.keys, maps_node.values):
        map_id = _label(key)
        keywords = _call_keywords(call, "MappingSpec")
        if not map_id or keywords is None:
            raise ValueError("Unsupported mapping")
        items.append(_mapping(map_id, keywords, gaps))
    for call in jobs_node.elts:
        keywords = _call_keywords(call, "Job")
        if keywords is None:
            raise ValueError("Unsupported job")
        items.extend(_job(keywords, gaps, paging_defs, auth_kinds))
    if len(items) > 100:
        raise ValueError("Import item limit exceeded")
    digest = hashlib.sha256(jobs_file.read_bytes() + maps_file.read_bytes()).hexdigest()
    return {"tenantId": tenant, "dryRun": True, "items": items, "sourceDigest": digest, "gaps": gaps,
            "counts": {kind: sum(item["kind"] == kind for item in items) for kind in ("tenant", "source", "job", "mapping")}}


def main() -> None:
    parser = argparse.ArgumentParser(description="Build a read-only tenant draft manifest")
    parser.add_argument("--py-root", required=True, type=Path)
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    result = build_manifest(args.py_root, args.tenant)
    if args.out.resolve().is_relative_to(args.py_root.resolve(strict=True)):
        raise ValueError("Output must stay outside the _PY checkout")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"counts": result["counts"], "reviewItems": len(result["gaps"])}))


if __name__ == "__main__":
    main()
