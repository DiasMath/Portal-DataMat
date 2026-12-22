import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from observer import send_snapshot, write_snapshot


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
        with patch("observer.urlopen", return_value=_Response()) as open_url:
            result = send_snapshot(payload, "https://example.test/api/pipelines/agent/snapshot", "t" * 32)
        request = open_url.call_args.args[0]
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(request.get_header("Authorization"), "Bearer " + "t" * 32)
        self.assertTrue(result["accepted"])

    def test_rejects_non_https_and_query(self):
        payload = {"tenantId": "TEST"}
        for url in ("http://example.test/api/pipelines/agent/snapshot", "https://example.test/api/pipelines/agent/snapshot?key=leak"):
            with self.assertRaises(ValueError):
                send_snapshot(payload, url, "t" * 32)

    def test_local_atomic_output(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "out.json"
            log = Path(folder) / "logs" / "tenant.log"
            count = write_snapshot({"tenantId": "TEST", "runs": []}, output, log)
            self.assertGreater(count, 0)
            self.assertEqual(output.read_text(encoding="utf-8").count("TEST"), 1)
            self.assertFalse(list(Path(folder).glob(".pipeline-snapshot-*")))


if __name__ == "__main__":
    unittest.main()
