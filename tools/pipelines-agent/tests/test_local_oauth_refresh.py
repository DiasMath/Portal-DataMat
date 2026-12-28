import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from local_oauth_refresh import TOKEN_URL, _Response, pinned_token_post, refresh_once


AUTH = {
    "kind": "oauth2_generic",
    "token_url_env": "OAUTH_TOKEN_URL",
    "client_id_env": "OAUTH_CLIENT_ID",
    "client_secret_env": "OAUTH_CLIENT_SECRET",
    "redirect_uri_env": "OAUTH_REDIRECT_URI",
}
ENV = {
    "OAUTH_TOKEN_URL": TOKEN_URL,
    "OAUTH_CLIENT_ID": "fake-client",
    "OAUTH_CLIENT_SECRET": "fake-secret",
    "OAUTH_REDIRECT_URI": "http://localhost/callback",
}


class LocalOAuthRefreshTests(unittest.TestCase):
    @staticmethod
    def _original_client():
        py_root = Path("D:/DATAMAT/_PY")
        if not (py_root / "core" / "auth" / "oauth2_client.py").is_file():
            return False
        sys.path.insert(0, str(py_root))
        from core.auth.oauth2_client import OAuth2Client  # noqa: F401
        return True

    def test_token_endpoint_is_exact_and_rejects_other_hosts_before_dns(self):
        with patch("local_oauth_refresh._resolve_public_ip") as dns:
            with self.assertRaises(Exception):
                pinned_token_post("https://other.example/token",
                                  data={"grant_type": "refresh_token", "refresh_token": "old"},
                                  auth=None, timeout=15)
            dns.assert_not_called()

    def test_rotating_refresh_token_is_persisted_by_existing_client(self):
        if not self._original_client():
            self.skipTest("_PY original unavailable")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            secrets = root / ".secrets"
            secrets.mkdir()
            cache = secrets / "oauth2_tokens_fake-client.json"
            cache.write_text(json.dumps({"access_token": "expired", "refresh_token": "old",
                                         "expires_at": 0}), encoding="utf-8")
            calls = []

            def fake_post(url, *, data, auth, timeout):
                calls.append((url, data["grant_type"], timeout))
                return _Response(200, json.dumps({"access_token": "new-access",
                                                  "refresh_token": "new-refresh",
                                                  "expires_in": 3600}).encode())

            with patch("local_oauth_refresh.read_job_and_mapping",
                       return_value=(SimpleNamespace(auth=AUTH), SimpleNamespace())), \
                    patch("local_oauth_refresh._load_env", return_value=ENV), \
                    patch.dict(os.environ, {"LOCALAPPDATA": directory}):
                result = refresh_once(root, "LOJAJUNTOS", "Fake job", post=fake_post)
            self.assertEqual(result, "AUTH_REFRESH_READY")
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0], (TOKEN_URL, "refresh_token", 15))
            persisted = json.loads(cache.read_text(encoding="utf-8"))
            self.assertEqual(persisted["refresh_token"], "new-refresh")
            self.assertEqual(persisted["access_token"], "new-access")

    def test_invalid_grant_is_sanitized_and_no_retry(self):
        if not self._original_client():
            self.skipTest("_PY original unavailable")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            secrets = root / ".secrets"
            secrets.mkdir()
            cache = secrets / "oauth2_tokens_fake-client.json"
            cache.write_text(json.dumps({"access_token": "expired", "refresh_token": "old",
                                         "expires_at": 0}), encoding="utf-8")
            calls = []

            def fake_post(url, *, data, auth, timeout):
                calls.append(1)
                return _Response(400, b'{"error":"invalid_grant"}')

            with patch("local_oauth_refresh.read_job_and_mapping",
                       return_value=(SimpleNamespace(auth=AUTH), SimpleNamespace())), \
                    patch("local_oauth_refresh._load_env", return_value=ENV), \
                    patch.dict(os.environ, {"LOCALAPPDATA": directory}):
                result = refresh_once(root, "LOJAJUNTOS", "Fake job", post=fake_post)
            self.assertEqual(result, "AUTH_REAUTH_REQUIRED")
            self.assertEqual(len(calls), 1)
            self.assertEqual(json.loads(cache.read_text(encoding="utf-8"))["refresh_token"], "old")

    def test_uncertain_refresh_blocks_repeated_post_until_cache_changes(self):
        if not self._original_client():
            self.skipTest("_PY original unavailable")
        from core.auth.oauth2_client import TokenPersistenceError
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            secrets = root / ".secrets"
            secrets.mkdir()
            cache = secrets / "oauth2_tokens_fake-client.json"
            cache.write_text(json.dumps({"access_token": "expired", "refresh_token": "old",
                                         "expires_at": 0}), encoding="utf-8")
            calls = []

            def uncertain(url, *, data, auth, timeout):
                calls.append(data["refresh_token"])
                raise TokenPersistenceError("fake response lost after rotation")

            def success(url, *, data, auth, timeout):
                calls.append(data["refresh_token"])
                return _Response(200, json.dumps({"access_token": "new-access",
                                                  "refresh_token": "new-refresh",
                                                  "expires_in": 3600}).encode())

            with patch("local_oauth_refresh.read_job_and_mapping",
                       return_value=(SimpleNamespace(auth=AUTH), SimpleNamespace())), \
                    patch("local_oauth_refresh._load_env", return_value=ENV), \
                    patch.dict(os.environ, {"LOCALAPPDATA": directory}):
                self.assertEqual(refresh_once(root, "LOJAJUNTOS", "Fake job", post=uncertain),
                                 "AUTH_REAUTH_REQUIRED")
                self.assertEqual(refresh_once(root, "LOJAJUNTOS", "Fake job", post=uncertain),
                                 "AUTH_REAUTH_REQUIRED")
                self.assertEqual(calls, ["old"])
                # A separate manual authorization has replaced the cache.
                cache.write_text(json.dumps({"access_token": "expired-again",
                                             "refresh_token": "manual-new",
                                             "expires_at": 0}), encoding="utf-8")
                self.assertEqual(refresh_once(root, "LOJAJUNTOS", "Fake job", post=success),
                                 "AUTH_REFRESH_READY")
                self.assertEqual(calls, ["old", "manual-new"])

    def test_concurrent_attempt_does_not_submit_second_post(self):
        if not self._original_client():
            self.skipTest("_PY original unavailable")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            secrets = root / ".secrets"
            secrets.mkdir()
            (secrets / "oauth2_tokens_fake-client.json").write_text(
                json.dumps({"access_token": "expired", "refresh_token": "old",
                            "expires_at": 0}), encoding="utf-8")
            posted, release = threading.Event(), threading.Event()
            calls = []

            def fake_post(url, *, data, auth, timeout):
                calls.append(1)
                posted.set()
                self.assertTrue(release.wait(3))
                return _Response(200, json.dumps({"access_token": "new-access",
                                                  "refresh_token": "new-refresh",
                                                  "expires_in": 3600}).encode())

            with patch("local_oauth_refresh.read_job_and_mapping",
                       return_value=(SimpleNamespace(auth=AUTH), SimpleNamespace())), \
                    patch("local_oauth_refresh._load_env", return_value=ENV), \
                    patch.dict(os.environ, {"LOCALAPPDATA": directory}), \
                    ThreadPoolExecutor(max_workers=2) as pool:
                first = pool.submit(refresh_once, root, "LOJAJUNTOS", "Fake job", post=fake_post)
                self.assertTrue(posted.wait(3))
                self.assertEqual(refresh_once(root, "LOJAJUNTOS", "Fake job", post=fake_post),
                                 "AUTH_REFRESH_PENDING")
                release.set()
                self.assertEqual(first.result(timeout=3), "AUTH_REFRESH_READY")
                self.assertEqual(calls, [1])

    def test_two_processes_share_pre_post_marker(self):
        if not self._original_client():
            self.skipTest("_PY original unavailable")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            secrets = root / ".secrets"
            secrets.mkdir()
            (secrets / "oauth2_tokens_fake-client.json").write_text(
                json.dumps({"access_token": "expired", "refresh_token": "old",
                            "expires_at": 0}), encoding="utf-8")
            ready, release_file, calls = root / "posted.txt", root / "release.txt", root / "calls.txt"
            code = r"""
import json, sys, time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0, sys.argv[1])
sys.path.insert(0, sys.argv[2])
import local_oauth_refresh as m
root, ready, release_file, calls = map(Path, sys.argv[3:7])
auth = {"kind":"oauth2_generic","token_url_env":"OAUTH_TOKEN_URL",
        "client_id_env":"OAUTH_CLIENT_ID","client_secret_env":"OAUTH_CLIENT_SECRET",
        "redirect_uri_env":"OAUTH_REDIRECT_URI"}
env = {"OAUTH_TOKEN_URL":m.TOKEN_URL,"OAUTH_CLIENT_ID":"fake-client",
       "OAUTH_CLIENT_SECRET":"fake-secret","OAUTH_REDIRECT_URI":"http://localhost/callback"}
def fake_post(url, *, data, auth, timeout):
    with calls.open("a", encoding="utf-8") as output:
        output.write("post\n")
    ready.write_text("sent", encoding="utf-8")
    deadline = time.monotonic() + 10
    while not release_file.exists() and time.monotonic() < deadline:
        time.sleep(0.05)
    if not release_file.exists():
        raise RuntimeError("test barrier was not released")
    return m._Response(200, json.dumps({"access_token":"new-access",
                                         "refresh_token":"new-refresh",
                                         "expires_in":3600}).encode())
with patch.object(m, "read_job_and_mapping",
                  return_value=(SimpleNamespace(auth=auth), SimpleNamespace())), \
     patch.object(m, "_load_env", return_value=env):
    print(m.refresh_once(root, "LOJAJUNTOS", "Fake job", post=fake_post), flush=True)
"""
            args = [sys.executable, "-B", "-c", code,
                    str(Path(__file__).resolve().parents[1]), "D:/DATAMAT/_PY",
                    str(root), str(ready), str(release_file), str(calls)]
            env = {**os.environ, "LOCALAPPDATA": directory}
            first = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                     text=True, env=env)
            try:
                for _ in range(50):
                    if ready.exists():
                        break
                    if first.poll() is not None:
                        break
                    time.sleep(0.1)
                self.assertTrue(ready.exists(), "first process never reached fake POST")
                second = subprocess.run(args, capture_output=True, text=True, env=env, timeout=5)
                self.assertEqual(second.returncode, 0, second.stderr)
                self.assertEqual(second.stdout.strip(), "AUTH_REFRESH_PENDING")
                release_file.write_text("go", encoding="utf-8")
                out, err = first.communicate(timeout=5)
                self.assertEqual(first.returncode, 0, err)
                self.assertEqual(out.strip(), "AUTH_REFRESH_READY")
                self.assertEqual(calls.read_text(encoding="utf-8").splitlines(), ["post"])
            finally:
                release_file.write_text("go", encoding="utf-8")
                if first.poll() is None:
                    first.kill()
                    first.communicate(timeout=5)

    def test_pinned_post_uses_public_ip_and_tls_hostname(self):
        raw, tls, context, connection = MagicMock(), MagicMock(), MagicMock(), MagicMock()
        context.wrap_socket.return_value = tls
        response = connection.getresponse.return_value
        response.status = 200
        response.read.side_effect = [b'{"access_token":"fake"}', b""]
        with patch("local_oauth_refresh._resolve_public_ip", return_value="8.8.8.8"), \
                patch("local_oauth_refresh.socket.socket", return_value=raw), \
                patch("local_oauth_refresh.ssl.create_default_context", return_value=context), \
                patch("local_oauth_refresh.http.client.HTTPConnection", return_value=connection):
            result = pinned_token_post(TOKEN_URL,
                data={"grant_type": "refresh_token", "refresh_token": "old"},
                auth=requests.auth.HTTPBasicAuth("client", "secret"), timeout=15)
        raw.connect.assert_called_once_with(("8.8.8.8", 443))
        context.wrap_socket.assert_called_once_with(raw, server_hostname="www.bling.com.br")
        self.assertEqual(connection.request.call_args.args[:2],
                         ("POST", "/Api/v3/oauth/token"))
        self.assertEqual(result.status_code, 200)

    def test_ambiguous_upstream_failure_is_not_retried(self):
        if not self._original_client():
            self.skipTest("_PY original unavailable")
        from core.auth.oauth2_client import TokenPersistenceError
        raw, tls, context, connection = MagicMock(), MagicMock(), MagicMock(), MagicMock()
        context.wrap_socket.return_value = tls
        response = connection.getresponse.return_value
        response.status = 500
        response.read.side_effect = [b'{"error":"server_error"}', b""]
        with patch("local_oauth_refresh._resolve_public_ip", return_value="8.8.8.8"), \
                patch("local_oauth_refresh.socket.socket", return_value=raw), \
                patch("local_oauth_refresh.ssl.create_default_context", return_value=context), \
                patch("local_oauth_refresh.http.client.HTTPConnection", return_value=connection):
            with self.assertRaises(TokenPersistenceError):
                pinned_token_post(TOKEN_URL,
                    data={"grant_type": "refresh_token", "refresh_token": "old"},
                    auth=requests.auth.HTTPBasicAuth("client", "secret"), timeout=15)


if __name__ == "__main__":
    unittest.main()
