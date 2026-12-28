"""Opt-in transport of static, allowlisted tenant inventory metadata."""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from datetime import datetime, timezone
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, build_opener

from observer import _NoRedirect
from command_plan import TENANT_ID


PATH = "/api/pipelines/agent/inventory"
MAX_BODY = 128 * 1024
MAX_ITEMS = 200
MAX_FIELDS = 200
SENSITIVE = re.compile(r"password|passwd|secret|token|credential|api_?key|auth", re.I)


class InventorySendError(RuntimeError):
    """Safe transport failure without response body or credentials."""


def _label(value: object, *, nullable: bool = False) -> str | None:
    if nullable and value is None:
        return None
    if (not isinstance(value, str) or not 1 <= len(value) <= 120 or not value.strip()
            or SENSITIVE.search(value) or not all(char in " _.-" or unicodedata.category(char)[0] in {"L", "N"} for char in value)):
        raise ValueError("Inventory contains an unsafe label")
    return value


def portal_payload(manifest: dict, *, captured_at: str | None = None) -> dict:
    if (manifest.get("schemaVersion") != 1 or not isinstance(manifest.get("tenantId"), str)
            or not TENANT_ID.fullmatch(manifest["tenantId"])
            or not isinstance(manifest.get("jobs"), list) or not isinstance(manifest.get("mappings"), list)):
        raise ValueError("Invalid static inventory")
    if len(manifest["jobs"]) > MAX_ITEMS or len(manifest["mappings"]) > MAX_ITEMS:
        raise ValueError("Inventory exceeds Portal item limit")
    jobs = []
    for job in manifest["jobs"]:
        if not isinstance(job, dict) or not job.get("available") or not isinstance(job.get("name"), str):
            raise ValueError("Dynamic job metadata cannot be sent")
        name = _label(job["name"])
        jobs.append({"id": "job-" + hashlib.sha256(name.encode("utf-8")).hexdigest()[:24],
                     "name": name, "source": _label(job.get("type"), nullable=True),
                     "stgTable": _label(job.get("table"), nullable=True),
                     "mappingName": _label(job.get("map_id"), nullable=True)})
    mappings = []
    for mapping in manifest["mappings"]:
        if (not isinstance(mapping, dict) or not mapping.get("available")
                or not isinstance(mapping.get("id"), str) or not isinstance(mapping.get("targetFields"), list)
                or len(mapping["targetFields"]) > MAX_FIELDS):
            raise ValueError("Dynamic mapping metadata cannot be sent")
        name = _label(mapping["id"])
        fields = [_label(field) for field in mapping["targetFields"]]
        if len(set(fields)) != len(fields):
            raise ValueError("Duplicate target fields")
        mappings.append({"id": "mapping-" + hashlib.sha256(name.encode("utf-8")).hexdigest()[:24],
                         "name": name, "fieldCount": len(fields),
                         "sourceFields": [], "targetFields": fields})
    return {"schemaVersion": 1, "source": "local_inventory_readonly", "tenantId": manifest["tenantId"],
            "capturedAt": captured_at or datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "jobs": jobs, "mappings": mappings}


def send_inventory(manifest: dict, endpoint: str, key: str, *, allow_local_http: bool = False) -> dict:
    parsed = urlsplit(endpoint)
    local = allow_local_http and parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    if ((parsed.scheme != "https" and not local) or not parsed.hostname or parsed.username or parsed.password
            or parsed.path != PATH or parsed.query or parsed.fragment):
        raise ValueError("Inventory endpoint must be exact HTTPS path or explicit loopback HTTP")
    if len(key) < 32 or "\r" in key or "\n" in key:
        raise ValueError("Invalid tenant inventory key")
    payload = portal_payload(manifest)
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(body) > MAX_BODY:
        raise ValueError("Inventory payload exceeds Portal limit")
    url = endpoint + "?" + urlencode({"tenantId": payload["tenantId"]})
    request = Request(url, data=body, headers={"Authorization": "Bearer " + key,
                                              "Content-Type": "application/json", "Accept": "application/json"},
                      method="POST")
    try:
        with build_opener(_NoRedirect).open(request, timeout=10) as response:
            if response.status != 200 or response.headers.get_content_type() != "application/json":
                raise InventorySendError("Portal did not acknowledge inventory")
            raw = response.read(16 * 1024 + 1)
    except InventorySendError:
        raise
    except Exception as exc:
        raise InventorySendError("Inventory transport failed") from exc
    if len(raw) > 16 * 1024:
        raise InventorySendError("Inventory response exceeds size limit")
    try:
        result = json.loads(raw)
    except (ValueError, UnicodeDecodeError) as exc:
        raise InventorySendError("Inventory response is invalid") from exc
    if (not isinstance(result, dict) or result.get("tenantId") != payload["tenantId"]
            or type(result.get("jobCount")) is not int or result["jobCount"] != len(payload["jobs"])
            or type(result.get("mappingCount")) is not int or result["mappingCount"] != len(payload["mappings"])
            or type(result.get("replay")) is not bool or not isinstance(result.get("receivedAt"), str)):
        raise InventorySendError("Portal did not confirm expected inventory")
    return {"accepted": True, "replay": result["replay"],
            "jobCount": result["jobCount"], "mappingCount": result["mappingCount"]}
