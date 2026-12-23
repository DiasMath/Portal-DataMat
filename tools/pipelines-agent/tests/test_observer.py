import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from observer import _NoRedirect, send_snapshot, write_snapshot


class _Response:
    status = 200

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self, *_args):
        return b'{"accepted":true,"tenantId":"TEST","receivedAt":"2026-12-22T12:00:00Z"}'


class ObserverTests(unittest.TestCase):
    def test_post_is_opt_in_and_uses_bearer_header(self):
        payload = {"schemaVersion": 1, "tenantId": "TEST", "runs": []}
        with patch("observer.build_opener") as opener:
            opener.return_value.open.return_value = _Response()
            result = send_snapshot(payload, "https://example.test/api/pipelines/agent/snapshot", "t" * 32)
        request = opener.return_value.open.call_args.args[0]
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(request.get_header("Authorization"), "Bearer " + "t" * 32)
        self.assertTrue(result["accepted"])

    def test_rejects_non_https_and_query(self):
        payload = {"tenantId": "TEST"}
        for url in ("http://example.test/api/pipelines/agent/snapshot", "https://example.test/api/pipelines/agent/snapshot?key=leak"):
            with self.assertRaises(ValueError):
                send_snapshot(payload, url, "t" * 32)

    def test_http_requires_explicit_loopback(self):
        payload = {"tenantId": "TEST"}
        with self.assertRaises(ValueError):
            send_snapshot(payload, "http://127.0.0.1:3200/api/pipelines/agent/snapshot", "t" * 32)
        with self.assertRaises(ValueError):
            send_snapshot(payload, "http://example.test/api/pipelines/agent/snapshot", "t" * 32, allow_local_http=True)
        with patch("observer.build_opener") as opener:
            opener.return_value.open.return_value = _Response()
            result = send_snapshot(payload, "http://127.0.0.1:3200/api/pipelines/agent/snapshot", "t" * 32, allow_local_http=True)
        self.assertTrue(result["accepted"])

    def test_redirect_does_not_forward_agent_key(self):
        self.assertIsNone(_NoRedirect().redirect_request(
            None, None, 302, "Found", {}, "https://other.example/snapshot",
        ))

    def test_local_atomic_output(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "out.json"
            log = Path(folder) / "logs" / "tenant.log"
            count = write_snapshot({"tenantId": "TEST", "runs": []}, output, log)
            self.assertGreater(count, 0)
            self.assertEqual(output.read_text(encoding="utf-8").count("TEST"), 1)
            self.assertFalse(list(Path(folder).glob(".pipeline-snapshot-*")))

    def test_nested_log_cannot_write_into_py_checkout(self):
        with tempfile.TemporaryDirectory() as folder:
            checkout = Path(folder) / "_PY"
            log = checkout / "tenants" / "CLIENTE" / "logs" / "tenant.log"
            output = checkout / "state" / "snapshot.json"
            with self.assertRaises(ValueError):
                write_snapshot({"tenantId": "CLIENTE", "runs": []}, output, log)
            self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
