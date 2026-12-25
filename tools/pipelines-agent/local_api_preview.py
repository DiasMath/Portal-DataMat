"""Bounded, local-only API preview. Never runs the _PY CLI or opens its database.

Tenant configuration is read as static Python syntax. Only the existing API
adapter and DataMat's in-memory extract/transform methods are reused. The
caller must enforce its own process timeout and authorize the tenant/job.
"""

from __future__ import annotations

import argparse
import ast
import contextlib
from datetime import date, datetime, timedelta
import http.client
import ipaddress
import json
import logging
import math
import os
import re
import socket
import ssl
import sys
import time
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlencode, urlsplit

sys.dont_write_bytecode = True

MAX_SOURCE_BYTES = 512 * 1024
MAX_REQUESTS = 25
MAX_RESPONSE_BYTES = 512 * 1024
MAX_TOTAL_BYTES = 4 * 1024 * 1024
MAX_COLUMNS = 50
MAX_CELL_CHARS = 160
DEADLINE_SECONDS = 30
TENANT_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}\Z")
SENSITIVE_COLUMN = re.compile(
    r"password|passwd|senha|secret|token|auth|credential|api.?key|private|cpf|cnpj|"
    r"e.?mail|telefone|celular|phone|address|endere[cç]o|documento|nome|name|"
    r"birth|nascimento|cart[aã]o|credit|iban|pix|conta.?banc", re.I,
)
SENSITIVE_VALUE = re.compile(
    r"(?:Bearer\s+\S+|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}|"
    r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b\d{11,14}\b)", re.I,
)
SENSITIVE_PARAM = re.compile(r"password|passwd|senha|secret|token|auth|credential|api.?key|private", re.I)
SENSITIVE_INPUT_VALUE = re.compile(r"(?:Bearer\s+\S+|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,})", re.I)
SAFE_FIELD = re.compile(r"[A-Za-z_][A-Za-z0-9_.-]{0,79}\Z")
SAFE_ENDPOINT = re.compile(r"[A-Za-z0-9_./~-]{1,200}\Z")


class PreviewError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _literal(node: ast.AST, names: dict[str, object], depth: int = 0) -> object:
    if depth > 16:
        raise PreviewError("CONFIG_UNSUPPORTED")
    if isinstance(node, ast.Constant) and type(node.value) in (str, int, float, bool, type(None)):
        return node.value
    if isinstance(node, ast.Name) and node.id in names:
        return names[node.id]
    if isinstance(node, (ast.List, ast.Tuple)) and len(node.elts) <= 500:
        return [_literal(item, names, depth + 1) for item in node.elts]
    if isinstance(node, ast.Dict) and len(node.keys) <= 500:
        result = {}
        for key, value in zip(node.keys, node.values):
            parsed_key = _literal(key, names, depth + 1)
            if type(parsed_key) not in (str, int) or parsed_key in result:
                raise PreviewError("CONFIG_UNSUPPORTED")
            result[parsed_key] = _literal(value, names, depth + 1)
        return result
    raise PreviewError("CONFIG_UNSUPPORTED")


def _static_file(path: Path) -> ast.Module:
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_SOURCE_BYTES:
        raise PreviewError("CONFIG_UNAVAILABLE")
    return ast.parse(path.read_text(encoding="utf-8-sig"), filename=path.name)


def _assignments(tree: ast.Module) -> dict[str, ast.AST]:
    result = {}
    for node in tree.body:
        target = node.target if isinstance(node, ast.AnnAssign) else None
        if isinstance(node, ast.Assign) and len(node.targets) == 1:
            target = node.targets[0]
        if isinstance(target, ast.Name):
            if target.id in result:
                raise PreviewError("CONFIG_UNSUPPORTED")
            result[target.id] = node.value
    return result


def _constructor(node: ast.AST, name: str, names: dict[str, object]) -> SimpleNamespace:
    if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Name) or node.func.id != name or node.args:
        raise PreviewError("CONFIG_UNSUPPORTED")
    values = {}
    for keyword in node.keywords:
        if not keyword.arg or keyword.arg in values:
            raise PreviewError("CONFIG_UNSUPPORTED")
        values[keyword.arg] = _literal(keyword.value, names)
    return SimpleNamespace(**values)


def read_job_and_mapping(root: Path, tenant: str, job_name: str) -> tuple[SimpleNamespace, SimpleNamespace]:
    if not TENANT_ID.fullmatch(tenant) or len(job_name) > 100 or not job_name.strip():
        raise PreviewError("INVALID_REQUEST")
    if not root.is_absolute() or root.is_symlink():
        raise PreviewError("INVALID_ROOT")
    root = root.resolve(strict=True)
    pipeline = root / "tenants" / tenant / "pipelines"
    if any(path.is_symlink() for path in (root / "tenants", root / "tenants" / tenant, pipeline)):
        raise PreviewError("CONFIG_UNAVAILABLE")
    jobs_assign = _assignments(_static_file(pipeline / "jobs.py"))
    mappings_assign = _assignments(_static_file(pipeline / "mappings.py"))
    jobs_node = jobs_assign.get("JOBS")
    mappings_node = mappings_assign.get("MAPPINGS")
    if not isinstance(jobs_node, (ast.List, ast.Tuple)) or not isinstance(mappings_node, ast.Dict):
        raise PreviewError("CONFIG_UNSUPPORTED")
    if len(jobs_node.elts) > 500 or len(mappings_node.keys) > 500:
        raise PreviewError("CONFIG_UNSUPPORTED")
    names: dict[str, object] = {}
    for name, value in jobs_assign.items():
        if name != "JOBS":
            try:
                names[name] = _literal(value, names)
            except PreviewError:
                continue
    found = [_constructor(node, "Job", names) for node in jobs_node.elts
             if isinstance(node, ast.Call) and any(kw.arg == "name" and isinstance(kw.value, ast.Constant)
                                                   and kw.value.value == job_name for kw in node.keywords)]
    if len(found) != 1:
        raise PreviewError("JOB_UNAVAILABLE")
    job = found[0]
    if getattr(job, "type", None) != "api":
        raise PreviewError("JOB_NOT_API")
    map_id = getattr(job, "map_id", None)
    matches = [(key, value) for key, value in zip(mappings_node.keys, mappings_node.values)
               if isinstance(key, ast.Constant) and key.value == map_id]
    if len(matches) != 1:
        raise PreviewError("MAPPING_UNAVAILABLE")
    mapping = _constructor(matches[0][1], "MappingSpec", {})
    if not isinstance(getattr(mapping, "src_to_tgt", None), dict):
        raise PreviewError("MAPPING_UNAVAILABLE")
    return job, mapping


def parent_preview_kind(tenant: str, job: SimpleNamespace, mapping: SimpleNamespace) -> str | None:
    """Allow only the two reviewed LOJAJUNTOS parent/child shapes."""
    parent = getattr(job, "parent_sync", None)
    endpoint = getattr(job, "endpoint", None)
    if not parent and isinstance(endpoint, str) and "{" not in endpoint and "}" not in endpoint:
        return None
    if tenant != "LOJAJUNTOS" or not isinstance(parent, dict):
        raise PreviewError("PARENT_JOB_UNSUPPORTED")
    if (getattr(job, "paging", None) != {"mode": "page", "page_param": "pagina", "size_param": "limite", "size": 100}
            or getattr(job, "data_path", None) != "data" or getattr(job, "id_key", "id") != "id"
            or getattr(job, "enrich_by_id", None) is not False
            or getattr(job, "requests_per_minute", None) != 180
            or getattr(job, "auth", {}).get("kind") != "oauth2_generic"
            or getattr(job, "params", None) or getattr(job, "param_matrix", None)
            or getattr(job, "param_sequence", None)):
        raise PreviewError("PARENT_JOB_UNSUPPORTED")
    if (getattr(job, "name", None) == "Carga STG Bling Módulos Situações"
            and getattr(job, "map_id", None) == "map_bling_modulos_situacoes"
            and endpoint == "situacoes/modulos/{id}"
            and parent == {"endpoint": "situacoes/modulos", "data_path": "data", "url_param_field": "id"}
            and getattr(mapping, "inherit_from_parent", None) == {
                "id": "CodModuloSituacao", "nome": "NomeModulo", "descricao": "DescricaoModulo"}
            and set(vars(mapping)) == {"src_to_tgt", "key_cols", "inherit_from_parent", "validation_rules"}
            and mapping.src_to_tgt == {"CodModuloSituacao": "CodModuloSituacao", "NomeModulo": "NomeModulo",
                                       "DescricaoModulo": "DescricaoModulo", "id": "CodSituacao",
                                       "nome": "NomeSituacao", "idHerdado": "CodSituacaoHerdada"}
            and mapping.key_cols == ["CodSituacao"]
            and mapping.validation_rules == {"CodModuloSituacao": {"nullable": False},
                                             "CodSituacao": {"nullable": False, "unique": True}}):
        return "url"
    if (getattr(job, "name", None) == "Carga STG Bling Saldo Produtos"
            and getattr(job, "map_id", None) == "map_bling_saldo_produtos"
            and endpoint == "estoques/saldos"
            and parent == {"endpoint": "produtos", "data_path": "data", "url_param_field": "id",
                           "chunk_size": 50, "inject_as": "param", "param_name": "idsProdutos[]"}
            and not getattr(mapping, "inherit_from_parent", None)
            and set(vars(mapping)) == {"src_to_tgt", "key_cols", "validation_rules"}
            and mapping.src_to_tgt == {"produto.id": "CodProduto", "saldoFisicoTotal": "SaldoFisicoTotal",
                                       "saldoVirtualTotal": "SaldoVirtualTotal"}
            and mapping.key_cols == ["CodProduto"]
            and mapping.validation_rules == {"CodProduto": {"nullable": False}}):
        return "param"
    raise PreviewError("PARENT_JOB_UNSUPPORTED")


def _draft_job_and_mapping(root: Path, tenant: str, value: object, mode: str) -> tuple[SimpleNamespace, SimpleNamespace, dict[str, str], str]:
    """Build a temporary API job from a closed, non-secret JSON contract."""
    if not TENANT_ID.fullmatch(tenant) or not root.is_absolute() or root.is_symlink() or not (root / "core" / "datamat.py").is_file():
        raise PreviewError("INVALID_ROOT")
    if not isinstance(value, dict) or set(value) - {"jobName", "baseUrl", "endpointPath", "authKind", "paging", "dataPath", "params", "fields", "keyCols", "recordPath", "metaCols"}:
        raise PreviewError("CONFIG_UNSUPPORTED")
    name, base_url, endpoint, auth_kind = (value.get(key) for key in ("jobName", "baseUrl", "endpointPath", "authKind"))
    if (not isinstance(name, str) or not 1 <= len(name) <= 100 or not isinstance(base_url, str)
            or len(base_url) > 300 or not isinstance(endpoint, str) or not SAFE_ENDPOINT.fullmatch(endpoint)
            or endpoint.startswith("/") or any(part in (".", "..") for part in endpoint.split("/"))
            or auth_kind not in ("none", "oauth2_generic", "api_key")):
        raise PreviewError("CONFIG_UNSUPPORTED")
    paging = value.get("paging", {"mode": "none"})
    if not isinstance(paging, dict) or set(paging) - {"mode", "pageParam", "sizeParam", "size", "startPage"} or paging.get("mode") not in ("page", "none"):
        raise PreviewError("CONFIG_UNSUPPORTED")
    if paging["mode"] == "page":
        if (not isinstance(paging.get("pageParam"), str) or not SAFE_FIELD.fullmatch(paging["pageParam"])
                or not isinstance(paging.get("sizeParam"), str) or not SAFE_FIELD.fullmatch(paging["sizeParam"])
                or type(paging.get("size")) is not int or not 1 <= paging["size"] <= 100
                or type(paging.get("startPage", 1)) is not int or not 0 <= paging.get("startPage", 1) <= 1000):
            raise PreviewError("CONFIG_UNSUPPORTED")
    data_path, record_path = value.get("dataPath"), value.get("recordPath")
    if any(item is not None and (not isinstance(item, str) or not SAFE_FIELD.fullmatch(item)) for item in (data_path, record_path)):
        raise PreviewError("CONFIG_UNSUPPORTED")
    params = value.get("params", {})
    if not isinstance(params, dict) or len(params) > 20:
        raise PreviewError("CONFIG_UNSUPPORTED")
    for key, param in params.items():
        if (not isinstance(key, str) or not SAFE_FIELD.fullmatch(key) or SENSITIVE_PARAM.search(key)
                or type(param) not in (str, int, float, bool)
                or isinstance(param, float) and not math.isfinite(param)
                or isinstance(param, str) and (len(param) > 100 or SENSITIVE_INPUT_VALUE.search(param))):
            raise PreviewError("CONFIG_UNSUPPORTED")
    fields, keys, meta = value.get("fields", []), value.get("keyCols", []), value.get("metaCols", [])
    if not isinstance(fields, list) or len(fields) > MAX_COLUMNS or mode == "preview" and not fields:
        raise PreviewError("MAPPING_UNAVAILABLE")
    mapping_fields = {}
    for field in fields:
        if not isinstance(field, dict) or set(field) != {"source", "target"}:
            raise PreviewError("CONFIG_UNSUPPORTED")
        source, target = field["source"], field["target"]
        if (not isinstance(source, str) or not SAFE_FIELD.fullmatch(source) or not isinstance(target, str)
                or not SAFE_FIELD.fullmatch(target) or source in mapping_fields or target in mapping_fields.values()):
            raise PreviewError("CONFIG_UNSUPPORTED")
        mapping_fields[source] = target
    if (not isinstance(keys, list) or len(keys) > 10 or any(not isinstance(key, str) or key not in mapping_fields.values() for key in keys)
            or not isinstance(meta, list) or len(meta) > 20 or any(not isinstance(key, str) or not SAFE_FIELD.fullmatch(key) for key in meta)):
        raise PreviewError("CONFIG_UNSUPPORTED")
    job = SimpleNamespace(name=name, type="api", map_id="draft_preview", endpoint=endpoint,
                          auth={"kind": auth_kind}, paging={"mode": paging["mode"],
                          "page_param": paging.get("pageParam", "page"),
                          "size_param": paging.get("sizeParam", "limit"),
                          "size": paging.get("size", 20), "start_page": paging.get("startPage", 1)},
                          data_path=data_path, params=params, enrich_by_id=False, min_rows=0)
    mapping = SimpleNamespace(src_to_tgt=mapping_fields, key_cols=keys,
                              record_path=record_path, meta_cols=meta,
                              validation_rules={})
    env = _load_env(root, tenant) if auth_kind != "none" else {}
    if auth_kind != "none" and base_url.rstrip("/") != env.get("API_BASE_URL", "").rstrip("/"):
        # Tenant credentials must never be sent to another allowlisted host.
        raise PreviewError("AUTH_ORIGIN_DENIED")
    return job, mapping, env, base_url


def _load_env(root: Path, tenant: str) -> dict[str, str]:
    from dotenv import dotenv_values
    tenant_dir = root / "tenants" / tenant
    if any(path.is_symlink() for path in (root / "tenants", tenant_dir, tenant_dir / "config")):
        raise PreviewError("ENV_UNAVAILABLE")
    env = {}
    for path in (root / ".env", root / "tenants" / tenant / "config" / ".env"):
        if path.is_symlink() or not path.is_file():
            raise PreviewError("ENV_UNAVAILABLE")
        for key, value in dotenv_values(path).items():
            if value is not None:
                env[key] = value
    return env


def _origin(base_url: str, allowed_hosts: str) -> tuple[str, str]:
    parts = urlsplit(base_url)
    host = (parts.hostname or "").lower().rstrip(".")
    allowed = {item.strip().lower().rstrip(".") for item in allowed_hosts.split(",") if item.strip()}
    if (parts.scheme != "https" or not host or host not in allowed or parts.username or parts.password
            or parts.query or parts.fragment or parts.port not in (None, 443)
            or "%" in base_url or "\\" in base_url
            or any(segment in (".", "..") for segment in parts.path.split("/"))):
        raise PreviewError("ORIGIN_DENIED")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        raise PreviewError("ORIGIN_DENIED")
    return host, parts.path.rstrip("/")


def _public_dns(host: str, resolver=socket.getaddrinfo) -> str:
    try:
        addresses = resolver(host, 443, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(item[4][0]).is_global for item in addresses):
            raise PreviewError("ORIGIN_DENIED")
        return addresses[0][4][0]
    except (OSError, ValueError, IndexError) as exc:
        raise PreviewError("ORIGIN_DENIED") from exc


class _StaticAuth:
    def __init__(self, headers: dict[str, str], params: dict[str, str] | None = None):
        self.headers = headers
        self.params = params or {}

    def get_auth_headers(self):
        return self.headers

    def get_auth_params(self):
        return self.params


def _auth(job: SimpleNamespace, env: dict[str, str], root: Path) -> _StaticAuth | None:
    config = getattr(job, "auth", None) or {}
    kind = config.get("kind", "none")
    if kind == "none":
        return None
    if kind == "oauth2_generic":
        client_id = env.get(config.get("client_id_env", "OAUTH_CLIENT_ID"), "")
        if not client_id or not re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", client_id):
            raise PreviewError("AUTH_UNAVAILABLE")
        cache = root / ".secrets" / f"oauth2_tokens_{client_id}.json"
        if cache.is_symlink() or not cache.is_file() or cache.stat().st_size > 64 * 1024:
            raise PreviewError("AUTH_UNAVAILABLE")
        tokens = json.loads(cache.read_text(encoding="utf-8"))
        token = tokens.get("access_token")
        if not isinstance(token, str) or not token or float(tokens.get("expires_at", 0)) <= time.time() + 30:
            raise PreviewError("AUTH_EXPIRED")
        return _StaticAuth({"Authorization": f"Bearer {token}"})
    if kind == "api_key":
        key = env.get(config.get("key_env", "API_KEY"), "")
        if not key:
            raise PreviewError("AUTH_UNAVAILABLE")
        value = str(config.get("key_prefix", "")) + key
        if config.get("send_as", "header") == "query":
            return _StaticAuth({}, {str(config.get("param_name", "api_key")): value})
        header = str(config.get("header_name", "X-API-Key"))
        if not re.fullmatch(r"[A-Za-z0-9-]{1,64}", header):
            raise PreviewError("AUTH_UNAVAILABLE")
        return _StaticAuth({header: value})
    raise PreviewError("AUTH_UNSUPPORTED")


def _date_format(value: object) -> str:
    formats = {"yyyy-mm-dd": "%Y-%m-%d", "dd/mm/yyyy": "%d/%m/%Y",
               "%Y-%m-%d": "%Y-%m-%d", "%d/%m/%Y": "%d/%m/%Y"}
    if value not in formats:
        raise PreviewError("CONFIG_UNSUPPORTED")
    return formats[value]


def _apply_runtime_params(job: SimpleNamespace, now: datetime | None = None) -> None:
    """Mirror only _PY's date request parameters; never touch load settings."""
    now = now or datetime.now()
    job.params = dict(getattr(job, "params", None) or {})
    job.param_sequence = list(getattr(job, "param_sequence", None) or [])
    full = getattr(job, "full_load_config", None) or {}
    incremental = getattr(job, "incremental_config", None) or {}
    weekday = full.get("weekday", -1)
    full_today = type(weekday) is int and 1 <= weekday <= 7 and now.weekday() == weekday - 1
    if full_today:
        years = full.get("years", [])
        if not isinstance(years, list) or len(years) > 16:
            raise PreviewError("CONFIG_UNSUPPORTED")
        start_key, end_key = full.get("date_param_start"), full.get("date_param_end")
        if years and (not isinstance(start_key, str) or not isinstance(end_key, str)):
            raise PreviewError("CONFIG_UNSUPPORTED")
        fmt = _date_format(full.get("date_format", "yyyy-mm-dd"))
        for year in years:
            if type(year) is not int or not 2000 <= year <= 2100:
                raise PreviewError("CONFIG_UNSUPPORTED")
            job.param_sequence.append({start_key: date(year, 1, 1).strftime(fmt),
                                       end_key: date(year, 12, 31).strftime(fmt)})
        filter_key, filter_value = full.get("date_filter_param"), full.get("date_filter_value")
        if filter_key and filter_value:
            job.params[filter_key] = filter_value
    elif incremental.get("enabled", False):
        days = incremental.get("days_to_load", 30)
        start_key = incremental.get("date_param_start")
        end_key = incremental.get("date_param_end")
        if type(days) is not int or not 0 <= days <= 3660:
            raise PreviewError("CONFIG_UNSUPPORTED")
        if start_key:
            if not isinstance(start_key, str) or (end_key is not None and not isinstance(end_key, str)):
                raise PreviewError("CONFIG_UNSUPPORTED")
            fmt = _date_format(incremental.get("date_format", "yyyy-mm-dd"))
            job.params[start_key] = (now - timedelta(days=days)).strftime(fmt)
            if end_key:
                job.params[end_key] = now.strftime(fmt)
            filter_key, filter_value = incremental.get("date_filter_field"), incremental.get("date_filter_value")
            if filter_key and filter_value:
                job.params[filter_key] = filter_value


class _PinnedHTTPResponse:
    def __init__(self, connection: http.client.HTTPConnection, response: http.client.HTTPResponse):
        self.connection = connection
        self.response = response
        self.status_code = response.status
        self.headers = {"Content-Length": response.getheader("Content-Length", "0")}

    def iter_content(self, chunk_size: int):
        while chunk := self.response.read(chunk_size):
            yield chunk

    def close(self):
        self.response.close()
        self.connection.close()


def _pinned_https_get(host: str, ip: str, target: str, headers: dict[str, str],
                      timeout: float) -> _PinnedHTTPResponse:
    """Dial the vetted numeric IP; TLS SNI and certificate match the original host."""
    address = ipaddress.ip_address(ip)
    raw = socket.socket(socket.AF_INET6 if address.version == 6 else socket.AF_INET, socket.SOCK_STREAM)
    connection = None
    tls = None
    try:
        raw.settimeout(timeout)
        raw.connect((ip, 443, 0, 0) if address.version == 6 else (ip, 443))
        tls = ssl.create_default_context().wrap_socket(raw, server_hostname=host)
        connection = http.client.HTTPConnection(host, port=443, timeout=timeout)
        connection.sock = tls
        connection.request("GET", target, headers={**headers, "Host": host, "Connection": "close"})
        return _PinnedHTTPResponse(connection, connection.getresponse())
    except Exception:
        if connection is not None:
            connection.close()
        elif tls is not None:
            tls.close()
        else:
            raw.close()
        raise


class SafeGet:
    def __init__(self, host: str, base_path: str, *, transport=None, resolver=socket.getaddrinfo,
                 clock=time.monotonic, request_budget: int = MAX_REQUESTS):
        if type(request_budget) is not int or not 1 <= request_budget <= MAX_REQUESTS:
            raise PreviewError("INVALID_REQUEST")
        self.transport = transport or _pinned_https_get
        self.host = host
        self.base_path = base_path
        self.resolver = resolver
        self.clock = clock
        self.deadline = clock() + DEADLINE_SECONDS
        self.requests = 0
        self.request_budget = request_budget
        self.bytes = 0

    def __call__(self, url: str, *, headers: dict, params: dict, timeout: int):
        parts = urlsplit(url)
        path = parts.path
        if (parts.scheme != "https" or (parts.hostname or "").lower().rstrip(".") != self.host
                or parts.port not in (None, 443) or parts.username or parts.password or parts.query or parts.fragment
                or not (path == self.base_path or path.startswith(self.base_path + "/"))
                or any(segment in (".", "..") for segment in path.split("/"))):
            raise PreviewError("ORIGIN_DENIED")
        remaining = self.deadline - self.clock()
        if remaining <= 0 or self.requests >= self.request_budget:
            raise PreviewError("BUDGET_EXCEEDED")
        ip = _public_dns(self.host, self.resolver)
        self.requests += 1
        if any(key.lower() in {"host", "connection", "transfer-encoding", "content-length"} for key in headers):
            raise PreviewError("INVALID_HEADERS")
        query = urlencode(params, doseq=True)
        target = path + ("?" + query if query else "")
        if len(target) > 8192:
            raise PreviewError("BUDGET_EXCEEDED")
        try:
            response = self.transport(self.host, ip, target, headers, min(8, remaining))
        except (OSError, ssl.SSLError, http.client.HTTPException, ValueError) as exc:
            raise PreviewError("UPSTREAM_UNREACHABLE") from exc
        try:
            if 300 <= response.status_code < 400:
                raise PreviewError("REDIRECT_DENIED")
            if int(response.headers.get("Content-Length", "0")) > MAX_RESPONSE_BYTES:
                raise PreviewError("RESPONSE_TOO_LARGE")
            data = bytearray()
            for chunk in response.iter_content(chunk_size=8192):
                data.extend(chunk)
                if len(data) > MAX_RESPONSE_BYTES or self.bytes + len(data) > MAX_TOTAL_BYTES:
                    raise PreviewError("RESPONSE_TOO_LARGE")
            self.bytes += len(data)
            if response.status_code == 401:
                raise PreviewError("UPSTREAM_UNAUTHORIZED")
            if response.status_code == 403:
                raise PreviewError("UPSTREAM_FORBIDDEN")
            if response.status_code == 404:
                raise PreviewError("UPSTREAM_NOT_FOUND")
            if response.status_code == 429:
                raise PreviewError("UPSTREAM_RATE_LIMITED")
            if response.status_code >= 500:
                raise PreviewError("UPSTREAM_UNAVAILABLE")
            if response.status_code >= 400:
                raise PreviewError("UPSTREAM_BAD_REQUEST")
            payload = json.loads(data)
            return _JsonResponse(payload)
        except ValueError as exc:
            raise PreviewError("UPSTREAM_ERROR") from exc
        finally:
            response.close()


class _JsonResponse:
    status_code = 200

    def __init__(self, payload: object):
        self.payload = payload

    def json(self):
        return self.payload

    def raise_for_status(self):
        return None


class _ForbiddenDatabase:
    def __getattr__(self, _name):
        raise PreviewError("DATABASE_ACCESS_DENIED")


class _TimedAdapter:
    def __init__(self, adapter, clock):
        self.adapter = adapter
        self.clock = clock
        self.extraction_ms = 0
        self.raw_count = 0
        self.raw = None

    def extract_raw(self):
        started = self.clock()
        raw = self.adapter.extract_raw()
        self.raw = raw
        self.extraction_ms = round((self.clock() - started) * 1000)
        self.raw_count = len(raw) if raw is not None else 0
        return raw


def _cell(value: object) -> object:
    import pandas as pd
    if value is None:
        return None
    if isinstance(value, (dict, list, tuple)):
        return "[complex value]"
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value if not isinstance(value, float) or math.isfinite(value) else None
    if isinstance(value, (pd.Timestamp,)):
        return value.isoformat()
    if pd.isna(value):
        return None
    text = str(value)[:MAX_CELL_CHARS]
    return "[masked]" if SENSITIVE_VALUE.search(text) else text


def _sample(df, rows: int) -> tuple[list[dict], list[dict], bool]:
    if len(df.columns) > MAX_COLUMNS:
        raise PreviewError("TOO_MANY_COLUMNS")
    if not df.columns.is_unique:
        raise PreviewError("INVALID_COLUMN")
    columns = []
    records = []
    for name in df.columns:
        label = str(name)
        if len(label) > 100 or not re.fullmatch(r"[\w .-]+", label, re.UNICODE):
            raise PreviewError("INVALID_COLUMN")
        columns.append({"name": label, "dtype": str(df[name].dtype)[:50]})
    for values in df.head(rows).itertuples(index=False, name=None):
        records.append({column["name"]: ("[masked]" if SENSITIVE_COLUMN.search(column["name"])
                                          else _cell(value)) for column, value in zip(columns, values)})
    # O adapter já limita a extração a `rows`; alcançar o limite não prova
    # que a API acabou. Sinalizamos que pode haver mais dados.
    return columns, records, len(df) >= rows


def run_preview(root: Path, tenant: str, job_name: str, rows: int, mode: str, *,
                transport=None, resolver=socket.getaddrinfo, clock=time.monotonic,
                draft_config: dict | None = None, request_budget: int = MAX_REQUESTS) -> dict:
    if (type(rows) is not int or not 1 <= rows <= 20 or mode not in ("probe", "preview")
            or type(request_budget) is not int or not 1 <= request_budget <= MAX_REQUESTS):
        raise PreviewError("INVALID_REQUEST")
    t0 = clock()
    if draft_config is None:
        job, mapping = read_job_and_mapping(root, tenant, job_name)
        _apply_runtime_params(job)
        env = _load_env(root, tenant)
        base_url = env.get("API_BASE_URL", "")
    else:
        job, mapping, env, base_url = _draft_job_and_mapping(root, tenant, draft_config, mode)
        job_name = job.name
    host, base_path = _origin(base_url, os.environ.get("PIPELINE_PREVIEW_ALLOWED_HOSTS", ""))
    endpoint = getattr(job, "endpoint", "")
    if not isinstance(endpoint, str) or not endpoint or endpoint.startswith("/") or "?" in endpoint or "#" in endpoint or "\\" in endpoint or any(part in (".", "..") for part in endpoint.split("/")):
        raise PreviewError("ENDPOINT_DENIED")
    parent_kind = parent_preview_kind(tenant, job, mapping) if draft_config is None else None
    if draft_config is not None and ("{" in endpoint or "}" in endpoint or getattr(job, "parent_sync", None)):
        raise PreviewError("PARENT_JOB_UNSUPPORTED")
    matrix = getattr(job, "param_matrix", None) or {}
    sequence = getattr(job, "param_sequence", None) or []
    if not isinstance(matrix, dict) or not isinstance(sequence, list):
        raise PreviewError("CONFIG_UNSUPPORTED")
    combinations = max(1, len(sequence))
    for values in matrix.values():
        if not isinstance(values, list) or not values:
            raise PreviewError("CONFIG_UNSUPPORTED")
        combinations *= len(values)
        if combinations > 16:
            raise PreviewError("BUDGET_EXCEEDED")
    if parent_kind and (matrix or sequence or getattr(job, "incremental_config", None)
                        or getattr(job, "full_load_config", None)):
        raise PreviewError("PARENT_JOB_UNSUPPORTED")
    auth = _auth(job, env, root.resolve())
    logging.disable(logging.CRITICAL)
    sys.path.insert(0, str(root.resolve()))
    try:
        from core.adapters.api_adapter import APISourceAdapter
        from core.datamat import DataMat
        safe_get = SafeGet(host, base_path, transport=transport, resolver=resolver, clock=clock,
                           request_budget=request_budget)
        if parent_kind:
            class BoundedParentAdapter(APISourceAdapter):
                """One parent page, then at most 20 bounded children; never full ETL traversal."""
                coverage: dict[str, object]

                def _fetch_parent_child_pages(self, params_override):
                    parent = job.parent_sync
                    parent_url = base_url.rstrip("/") + "/" + parent["endpoint"]
                    parent_params = self._get_first_page_params(dict(params_override))
                    size_param = self.paging.get("size_param", "limite")
                    parent_params[size_param] = rows
                    parent_payload = self._make_request(parent_url, parent_params, self._main_rate_limiter).json()
                    parent_records = self._get_data_from_payload(parent_payload, parent["data_path"], expect_list=True)
                    parents = parent_records[:rows]
                    if any(not isinstance(item, dict) or type(item.get("id")) not in (int, str)
                           or not re.fullmatch(r"[1-9][0-9]{0,17}", str(item["id"])) for item in parents):
                        raise PreviewError("PARENT_ID_INVALID")
                    self.coverage = {"parentsObserved": len(parent_records), "parentsQueried": 0,
                                     "childRequests": 0, "childrenObserved": 0, "partial": True}
                    children: list[dict] = []
                    chunks = [[item] for item in parents] if parent_kind == "url" else [parents] if parents else []
                    for chunk in chunks:
                        if (len(children) >= rows or safe_get.requests >= safe_get.request_budget
                                or safe_get.deadline - clock() < 8.5):
                            break
                        ids = [str(item["id"]) for item in chunk]
                        child_url = base_url.rstrip("/") + "/" + (
                            "situacoes/modulos/" + ids[0] if parent_kind == "url" else endpoint)
                        child_params = self._get_first_page_params(dict(params_override))
                        child_params[size_param] = rows - len(children)
                        if parent_kind == "param":
                            child_params["idsProdutos[]"] = ids
                        child_payload = self._make_request(child_url, child_params, self._main_rate_limiter).json()
                        found = self._get_data_from_payload(child_payload, self.data_path, expect_list=True)
                        if any(not isinstance(item, dict) for item in found):
                            raise PreviewError("CHILD_DATA_INVALID")
                        if parent_kind == "param":
                            expected = set(ids)
                            if any(not isinstance(item.get("produto"), dict)
                                   or str(item["produto"].get("id")) not in expected for item in found):
                                raise PreviewError("PARENT_CHILD_MISMATCH")
                        else:
                            for item in found:
                                for parent_field, child_field in mapping.inherit_from_parent.items():
                                    item[child_field] = chunk[0].get(parent_field)
                        self.coverage["parentsQueried"] = int(self.coverage["parentsQueried"]) + len(chunk)
                        self.coverage["childRequests"] = int(self.coverage["childRequests"]) + 1
                        self.coverage["childrenObserved"] = int(self.coverage["childrenObserved"]) + len(found)
                        children.extend(found[:rows - len(children)])
                    if parents and self.coverage["childRequests"] == 0:
                        raise PreviewError("BUDGET_EXCEEDED" if safe_get.requests >= safe_get.request_budget
                                           else "PREVIEW_UNAVAILABLE")
                    return children

            adapter_class = BoundedParentAdapter
        else:
            adapter_class = APISourceAdapter
        adapter = adapter_class(
            endpoint=endpoint, auth={"kind": "none"}, base_url=base_url,
            paging=getattr(job, "paging", None), params=getattr(job, "params", None),
            param_matrix=getattr(job, "param_matrix", None), param_sequence=getattr(job, "param_sequence", None),
            enrich_by_id=getattr(job, "enrich_by_id", False),
            enrichment_strategy="sequential",
            row_limit=rows, data_path=getattr(job, "data_path", None),
            detail_data_path=getattr(job, "detail_data_path", None),
            requests_per_minute=getattr(job, "requests_per_minute", 60),
            enrichment_requests_per_minute=getattr(job, "enrichment_requests_per_minute", None),
            delay_between_pages_ms=getattr(job, "delay_between_pages_ms", None),
            max_passes=1, id_key=getattr(job, "id_key", "id"), _http_get=safe_get,
            parent_sync=getattr(job, "parent_sync", None) if parent_kind else None,
            inherit_from_parent=getattr(mapping, "inherit_from_parent", None) if parent_kind else None,
        )
        adapter._auth_client = auth
        adapter._max_retries = 1
        if mode == "probe":
            params = dict(getattr(job, "params", None) or {})
            for key, values in (getattr(job, "param_matrix", None) or {}).items():
                if not isinstance(values, list) or not values:
                    raise PreviewError("CONFIG_UNSUPPORTED")
                params[key] = values[0]
            sequence = getattr(job, "param_sequence", None) or []
            if sequence:
                params.update(sequence[0])
            probe_url = base_url.rstrip("/") + "/" + job.parent_sync["endpoint"] if parent_kind else adapter.full_endpoint_url
            probe_params = adapter._get_first_page_params(params)
            if parent_kind:
                probe_params[adapter.paging.get("size_param", "limite")] = rows
            adapter._make_request(probe_url, probe_params, adapter._main_rate_limiter)
            return {"status": "ok", "mode": mode, "jobName": job_name, "sourceType": "api",
                    "columns": [], "rows": [], "rowCount": 0, "truncated": False,
                    "requestsUsed": safe_get.requests,
                    "timingsMs": {"total": round((clock() - t0) * 1000)}}
        # DataMat extract/transform only references self.log and in-memory helpers.
        # A sentinel makes future database access fail closed if those methods change.
        datamat = object.__new__(DataMat)
        datamat.engine = _ForbiddenDatabase()
        datamat.log = logging.getLogger("pipeline.preview.null")
        job.min_rows = 0  # A bounded sample cannot satisfy a full-load minimum.
        timed_adapter = _TimedAdapter(adapter, clock)
        transform_started = clock()
        dataframe = datamat.run_etl_job_extract_only(timed_adapter, job, mapping)
        job_ms = round((clock() - transform_started) * 1000)
        columns, sample, truncated = _sample(dataframe, rows)
        result = {"status": "ok", "mode": mode, "jobName": job_name, "sourceType": "api",
                "columns": columns, "rows": sample, "rowCount": len(sample),
                "requestsUsed": safe_get.requests,
                "truncated": bool(parent_kind) or truncated or timed_adapter.raw_count > rows,
                "timingsMs": {"total": round((clock() - t0) * 1000),
                              "extraction": timed_adapter.extraction_ms,
                              "mapping": max(0, job_ms - timed_adapter.extraction_ms)}}
        if parent_kind:
            result["coverage"] = adapter.coverage
        if mode == "preview":
            import pandas as pd
            raw = timed_adapter.raw
            normalized = raw if isinstance(raw, pd.DataFrame) else datamat._normalize_data(raw, mapping, job_name) if raw else pd.DataFrame()
            source_fields = [str(name) for name in normalized.columns]
            if len(source_fields) > 100 or any(not SAFE_FIELD.fullmatch(name) for name in source_fields):
                raise PreviewError("SOURCE_SCHEMA_UNAVAILABLE")
            missing = [name for name in mapping.src_to_tgt if name not in source_fields]
            result["sourcePrevalidation"] = {"state": "observed" if timed_adapter.raw_count else "unverified", "sourceFields": source_fields,
                                             "missingSource": missing, "nullableTargets": [mapping.src_to_tgt[name] for name in missing]}
        return result
    finally:
        sys.path.pop(0)


def _safe_error_code(exc: Exception) -> str:
    """Keep our sanitized network/guard code through the _PY extraction wrappers."""
    current: BaseException | None = exc
    for _ in range(6):
        if current is None:
            break
        if isinstance(current, PreviewError):
            return current.code
        current = current.__cause__
    return "PREVIEW_UNAVAILABLE"


def main() -> None:
    parser = argparse.ArgumentParser(description="Bounded local API preview")
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--tenant", required=True)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--job")
    source.add_argument("--config-stdin", action="store_true")
    parser.add_argument("--rows", required=True, type=int)
    parser.add_argument("--mode", required=True, choices=("probe", "preview"))
    parser.add_argument("--request-budget", type=int, default=MAX_REQUESTS)
    args = parser.parse_args()
    with open(os.devnull, "w", encoding="utf-8") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
        try:
            draft_config = None
            if args.config_stdin:
                payload = sys.stdin.buffer.read(16385)
                if len(payload) > 16384:
                    raise PreviewError("CONFIG_TOO_LARGE")
                draft_config = json.loads(payload)
            result = run_preview(args.root, args.tenant, args.job or "", args.rows, args.mode,
                                 draft_config=draft_config, request_budget=args.request_budget)
        except PreviewError as exc:
            result = {"status": "error", "errorCode": exc.code}
        except Exception as exc:
            result = {"status": "error", "errorCode": _safe_error_code(exc)}
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
