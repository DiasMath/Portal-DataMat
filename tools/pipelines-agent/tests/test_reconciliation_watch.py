import json
import tempfile
import unittest
from pathlib import Path

from reconciliation_watch import poll_once


class ReconciliationWatchTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        root = Path(self.folder.name)
        self.snapshot = root / "snapshot.json"
        self.state = root / "state.json"
        self.output = root / "out.json"
        self.snapshot.write_text(json.dumps({"schemaVersion": 1, "tenantId": "CLIENT_A",
                                             "runs": [{"startedAt": "2026-12-22T19:00:00"}]}), encoding="utf-8")
        self.result = {"source": "execution_logger_readonly", "tenantId": "CLIENT_A", "match": "matched",
                       "runStartedAt": "2026-12-22T19:00:00", "executionId": 42}
        self.sent = []

    def tearDown(self):
        self.folder.cleanup()

    def poll(self, result=None, *, send=True, tenant="CLIENT_A"):
        return poll_once(self.snapshot, self.state, self.output, tenant, {}, "America/Sao_Paulo",
                         send=send, endpoint="https://example.test/api/pipelines/agent/reconciliation" if send else "",
                         key="k" * 32, reconcile=lambda *_args, **_kwargs: result or self.result,
                         sender=lambda value, *_args, **_kwargs: self.sent.append(value) or {"accepted": True})

    def test_first_send_then_skip_identical_result(self):
        self.assertEqual(self.poll(), "sent")
        self.assertEqual(self.poll(), "unchanged")
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(json.loads(self.state.read_text(encoding="utf-8"))["tenantId"], "CLIENT_A")

    def test_changed_confirmed_result_is_sent_again(self):
        self.assertEqual(self.poll(), "sent")
        revised = {**self.result, "gateway": {"status": "success"}}
        self.assertEqual(self.poll(revised), "sent")
        self.assertEqual(len(self.sent), 2)

    def test_unknown_is_saved_locally_but_never_sent(self):
        unknown = {**self.result, "match": "unknown"}
        self.assertEqual(self.poll(unknown), "unknown")
        self.assertFalse(self.state.exists())
        self.assertEqual(self.sent, [])
        self.assertEqual(json.loads(self.output.read_text(encoding="utf-8"))["match"], "unknown")

    def test_tenant_mismatch_fails_closed(self):
        with self.assertRaisesRegex(ValueError, "Snapshot tenant"):
            self.poll(tenant="CLIENT_B")
        self.assertEqual(self.sent, [])

    def test_send_failure_does_not_mark_as_sent(self):
        def fail(*_args, **_kwargs):
            raise RuntimeError("transport")
        with self.assertRaisesRegex(RuntimeError, "transport"):
            poll_once(self.snapshot, self.state, self.output, "CLIENT_A", {}, "America/Sao_Paulo",
                      send=True, endpoint="https://example.test/api/pipelines/agent/reconciliation", key="k" * 32,
                      reconcile=lambda *_args, **_kwargs: self.result, sender=fail)
        self.assertFalse(self.state.exists())

    def test_missing_send_config_does_not_open_database_or_write_result(self):
        calls = []
        with self.assertRaisesRegex(ValueError, "send is not configured"):
            poll_once(self.snapshot, self.state, self.output, "CLIENT_A", {}, "America/Sao_Paulo",
                      send=True, endpoint="", key="short",
                      reconcile=lambda *_args, **_kwargs: calls.append("mysql") or self.result)
        self.assertEqual(calls, [])
        self.assertFalse(self.output.exists())
        self.assertFalse(self.state.exists())


if __name__ == "__main__":
    unittest.main()
