"""Opt-in, local OAuth refresh for read-only previews.

This process is detached from the HTTP request. It may outlive a disconnected
browser, because terminating it between a successful token response and cache
replacement could lose a rotating refresh token. It never prints credentials
or token contents.
"""

from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import logging
import os
import queue
import socket
import ssl
import sys
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import urlencode

import requests

from local_api_preview import PreviewError, _load_env, _public_dns, read_job_and_mapping

TOKEN_URL = "https://www.bling.com.br/Api/v3/oauth/token"
TOKEN_HOST = "www.bling.com.br"
TOKEN_PATH = "/Api/v3/oauth/token"
MAX_BODY = 64 * 1024


class RefreshError(Exception):
    pass


class _Response:
    def __init__(self, status: int, body: bytes):
        self.status_code = status
        self._body = body
        # The imported OAuth client can include response.text in exceptions.
        self.text = ""

    def json(self):
        return json.loads(self._body)

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError("OAuth endpoint rejected request", response=self)


def _resolve_public_ip(host: str, timeout: float = 4.0) -> str:
    result: queue.Queue[object] = queue.Queue(maxsize=1)

    def resolve() -> None:
        try:
            result.put(_public_dns(host))
        except Exception as exc:
            result.put(exc)

    threading.Thread(target=resolve, daemon=True).start()
    try:
        value = result.get(timeout=timeout)
    except queue.Empty as exc:
        raise RefreshError("AUTH_REFRESH_FAILED") from exc
    if isinstance(value, Exception):
        raise RefreshError("AUTH_REFRESH_FAILED") from value
    return str(value)


def pinned_token_post(url: str, *, data: dict, auth, timeout: int) -> _Response:
    """One bounded POST to the exact Bling token URL, without redirects."""
    if url != TOKEN_URL or data.get("grant_type") != "refresh_token" or not isinstance(data.get("refresh_token"), str):
        raise RefreshError("AUTH_ORIGIN_DENIED")
    if not 1 <= timeout <= 15:
        raise RefreshError("AUTH_REFRESH_FAILED")
    ip = _resolve_public_ip(TOKEN_HOST)
    deadline = time.monotonic() + timeout
    prepared = requests.Request("POST", url, data=data, auth=auth).prepare()
    body = prepared.body
    if not isinstance(body, (str, bytes)) or len(body) > 16 * 1024:
        raise RefreshError("AUTH_REFRESH_FAILED")
    if isinstance(body, str):
        body = body.encode("utf-8")
    address = socket.getaddrinfo(ip, 443, type=socket.SOCK_STREAM, flags=socket.AI_NUMERICHOST)[0]
    raw = socket.socket(address[0], socket.SOCK_STREAM)
    connection = None
    tls = None
    request_started = False
    try:
        raw.settimeout(max(0.1, deadline - time.monotonic()))
        raw.connect(address[4])
        tls = ssl.create_default_context().wrap_socket(raw, server_hostname=TOKEN_HOST)
        tls.settimeout(max(0.1, deadline - time.monotonic()))
        connection = http.client.HTTPConnection(TOKEN_HOST, port=443, timeout=timeout)
        connection.sock = tls
        request_started = True
        connection.request("POST", TOKEN_PATH, body=body, headers={
            "Host": TOKEN_HOST,
            "Authorization": prepared.headers["Authorization"],
            "Content-Type": "application/x-www-form-urlencoded",
            "Content-Length": str(len(body)),
            "Connection": "close",
            "Accept": "application/json",
        })
        response = connection.getresponse()
        if 300 <= response.status < 400:
            from core.auth.oauth2_client import TokenPersistenceError
            raise TokenPersistenceError("OAuth redirect after refresh submission")
        chunks = []
        count = 0
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise RefreshError("AUTH_REFRESH_FAILED")
            tls.settimeout(remaining)
            chunk = response.read(min(4096, MAX_BODY + 1 - count))
            if not chunk:
                break
            chunks.append(chunk)
            count += len(chunk)
            if count > MAX_BODY:
                from core.auth.oauth2_client import TokenPersistenceError
                raise TokenPersistenceError("OAuth response too large to persist safely")
        result = _Response(response.status, b"".join(chunks))
        if not 200 <= response.status < 300:
            # Only an explicit invalid_grant is safe to hand to _PY. Every
            # other response after submitting a rotating token is ambiguous.
            try:
                error = result.json().get("error", "")
                if isinstance(error, dict):
                    error = error.get("type", "")
            except (ValueError, AttributeError):
                error = ""
            if response.status not in (400, 401) or error != "invalid_grant":
                from core.auth.oauth2_client import TokenPersistenceError
                raise TokenPersistenceError("OAuth refresh outcome uncertain")
        return result
    except Exception as exc:
        if request_started:
            from core.auth.oauth2_client import TokenPersistenceError
            if not isinstance(exc, TokenPersistenceError):
                raise TokenPersistenceError("OAuth refresh outcome uncertain") from exc
        raise
    finally:
        if connection is not None:
            connection.close()
        elif tls is not None:
            tls.close()
        else:
            raw.close()


def _marker_path(root: Path, tenant: str, client_id: str) -> Path:
    local_app_data = os.environ.get("LOCALAPPDATA")
    if not local_app_data:
        raise RefreshError("AUTH_REFRESH_FAILED")
    directory = Path(local_app_data) / "DataMat" / "PipelineOAuthRefresh"
    if directory.is_symlink() or directory.parent.is_symlink():
        raise RefreshError("AUTH_REFRESH_FAILED")
    directory.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256((str(root.resolve()) + "\0" + tenant + "\0" + client_id).encode()).hexdigest()
    return directory / f"{digest}.json"


def _begin_attempt(marker: Path, fingerprint: str) -> str | None:
    if marker.is_symlink():
        return "AUTH_REFRESH_FAILED"
    if marker.exists():
        try:
            value = json.loads(marker.read_text(encoding="utf-8"))
            if value.get("fingerprint") == fingerprint:
                if value.get("phase") == "blocked":
                    return "AUTH_REAUTH_REQUIRED"
                age = time.time() - float(value.get("createdAt", 0))
                return "AUTH_REFRESH_PENDING" if 0 <= age < 180 else "AUTH_REAUTH_REQUIRED"
            marker.unlink()
        except (OSError, ValueError, TypeError, AttributeError):
            return "AUTH_REAUTH_REQUIRED"
    try:
        with marker.open("x", encoding="utf-8") as output:
            json.dump({"fingerprint": fingerprint, "createdAt": time.time(), "phase": "active"}, output)
            output.flush()
            os.fsync(output.fileno())
    except FileExistsError:
        return "AUTH_REFRESH_PENDING"
    except OSError:
        return "AUTH_REFRESH_FAILED"
    return None


def _block_attempt(marker: Path) -> None:
    # Even if this update fails, the pre-POST marker remains and blocks reuse
    # after its short pending interval.
    try:
        value = json.loads(marker.read_text(encoding="utf-8"))
        value["phase"] = "blocked"
        fd, temporary = tempfile.mkstemp(prefix="blocked-", suffix=".tmp", dir=marker.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as output:
                json.dump(value, output)
                output.flush()
                os.fsync(output.fileno())
            os.replace(temporary, marker)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
    except (OSError, ValueError, TypeError, AttributeError):
        pass


def refresh_once(root: Path, tenant: str, job_name: str, *, post=pinned_token_post) -> str:
    if tenant != "LOJAJUNTOS":
        return "AUTH_ORIGIN_DENIED"
    try:
        job, _mapping = read_job_and_mapping(root, tenant, job_name)
        config = getattr(job, "auth", None)
        if config != {
            "kind": "oauth2_generic",
            "token_url_env": "OAUTH_TOKEN_URL",
            "client_id_env": "OAUTH_CLIENT_ID",
            "client_secret_env": "OAUTH_CLIENT_SECRET",
            "redirect_uri_env": "OAUTH_REDIRECT_URI",
        }:
            return "AUTH_ORIGIN_DENIED"
        env = _load_env(root, tenant)
        if env.get("OAUTH_TOKEN_URL") != TOKEN_URL:
            return "AUTH_ORIGIN_DENIED"
        client_id = env.get("OAUTH_CLIENT_ID", "")
        client_secret = env.get("OAUTH_CLIENT_SECRET", "")
        redirect_uri = env.get("OAUTH_REDIRECT_URI", "")
        if not client_id or not client_secret or not redirect_uri:
            return "AUTH_REAUTH_REQUIRED"
        import re
        if not re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", client_id):
            return "AUTH_REAUTH_REQUIRED"
        secrets = root / ".secrets"
        cache = secrets / f"oauth2_tokens_{client_id}.json"
        if secrets.is_symlink() or cache.is_symlink() or not cache.is_file() or cache.stat().st_size > MAX_BODY:
            return "AUTH_REAUTH_REQUIRED"
        lock = cache.with_name(cache.name + ".lock")
        if lock.is_symlink():
            return "AUTH_REFRESH_FAILED"
        fingerprint = hashlib.sha256(cache.read_bytes()).hexdigest()
        marker = _marker_path(root, tenant, client_id)
        blocked = _begin_attempt(marker, fingerprint)
        if blocked:
            return blocked
        sys.path.insert(0, str(root))
        from core.auth.oauth2_client import OAuth2Client, TokenPersistenceError
        from core.errors.exceptions import AuthenticationError, InvalidGrantError
        client = OAuth2Client(token_url=TOKEN_URL, client_id=client_id,
                              client_secret=client_secret, redirect_uri=redirect_uri,
                              cache_path=cache, http_post=post)
        try:
            client.ensure_access_token()
        except InvalidGrantError:
            _block_attempt(marker)
            return "AUTH_REAUTH_REQUIRED"
        except TokenPersistenceError:
            _block_attempt(marker)
            return "AUTH_REAUTH_REQUIRED"
        except AuthenticationError:
            _block_attempt(marker)
            return "AUTH_REFRESH_FAILED"
        marker.unlink()
        return "AUTH_REFRESH_READY"
    except (PreviewError, RefreshError, OSError, ValueError, KeyError):
        return "AUTH_REFRESH_FAILED"
    except Exception:
        return "AUTH_REFRESH_FAILED"


def _write_state(directory: Path, code: str) -> None:
    name = directory / "result.json"
    fd, temporary = tempfile.mkstemp(prefix="result-", suffix=".tmp", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as output:
            json.dump({"code": code}, output)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, name)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True)
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--job", required=True)
    parser.add_argument("--state-dir", required=True)
    args = parser.parse_args()
    state_dir = Path(args.state_dir)
    temp_root = Path(tempfile.gettempdir()).resolve()
    if (not state_dir.is_absolute() or state_dir.is_symlink()
            or state_dir.parent.resolve() != temp_root
            or not state_dir.name.startswith("datamat-pipeline-oauth-")
            or not state_dir.is_dir()):
        return 2
    logging.disable(logging.CRITICAL)
    try:
        code = refresh_once(Path(args.root), args.tenant, args.job)
    except BaseException:
        code = "AUTH_REFRESH_FAILED"
    _write_state(state_dir, code)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
