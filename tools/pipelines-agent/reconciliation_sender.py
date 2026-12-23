"""Opt-in transport for a sanitized, matched MySQL reconciliation result."""

from __future__ import annotations

import json
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, build_opener

from command_plan import TENANT_ID
from observer import _NoRedirect


MAX_RESPONSE_BYTES = 16 * 1024
ENDPOINT_PATH = "/api/pipelines/agent/reconciliation"
PAYLOAD_FIELDS = {"schemaVersion", "source", "tenantId", "runStartedAt", "match", "reason",
                  "executionId", "dbStartedAt", "dbFinishedAt", "etl", "gateway",
                  "inconsistent", "timeZone", "windowSeconds"}


class ReconciliationSendError(RuntimeError):
    """Transport or response failed; message never includes server body/key."""


def send_reconciliation(result: dict, endpoint: str, key: str, *, allow_local_http: bool = False) -> dict:
    parsed = urlsplit(endpoint)
    local = allow_local_http and parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    if ((parsed.scheme != "https" and not local) or not parsed.hostname or parsed.username or parsed.password
            or parsed.path != ENDPOINT_PATH or parsed.query or parsed.fragment):
        raise ValueError("Reconciliation endpoint must be exact HTTPS path or explicit loopback HTTP")
    tenant = result.get("tenantId") if isinstance(result, dict) else None
    if (not isinstance(tenant, str) or not TENANT_ID.fullmatch(tenant)
            or set(result) != PAYLOAD_FIELDS or result.get("schemaVersion") != 1
            or result.get("source") != "execution_logger_readonly" or result.get("match") != "matched"
            or type(result.get("executionId")) is not int or result["executionId"] <= 0
            or result.get("windowSeconds") != 180):
        raise ValueError("Only matched, sanitized MySQL reconciliation may be sent")
    if len(key) < 32 or "\r" in key or "\n" in key:
        raise ValueError("Invalid tenant reconciliation key")
    body = json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(body) > 16 * 1024:
        raise ValueError("Reconciliation payload is too large")
    url = endpoint + "?" + urlencode({"tenantId": tenant})
    request = Request(url, data=body, headers={"Authorization": "Bearer " + key,
                                               "Content-Type": "application/json", "Accept": "application/json"},
                      method="POST")
    try:
        with build_opener(_NoRedirect).open(request, timeout=10) as response:
            if response.status != 200 or response.headers.get_content_type() != "application/json":
                raise ReconciliationSendError("Portal did not acknowledge reconciliation")
            raw = response.read(MAX_RESPONSE_BYTES + 1)
    except ReconciliationSendError:
        raise
    except Exception as exc:
        raise ReconciliationSendError("Reconciliation transport failed") from exc
    if len(raw) > MAX_RESPONSE_BYTES:
        raise ReconciliationSendError("Reconciliation response is too large")
    try:
        answer = json.loads(raw)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ReconciliationSendError("Reconciliation response is invalid") from exc
    if (not isinstance(answer, dict) or answer.get("accepted") is not True
            or not isinstance(answer.get("runId"), str) or not answer["runId"]
            or type(answer.get("replay")) is not bool):
        raise ReconciliationSendError("Portal did not confirm reconciliation")
    return {"accepted": True, "runId": answer["runId"], "replay": answer["replay"]}
