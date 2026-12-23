import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from reconciliation_sender import ReconciliationSendError, send_reconciliation


KEY = "r" * 40
RESULT = {"schemaVersion": 1, "source": "execution_logger_readonly", "tenantId": "TEST",
          "runStartedAt": "2026-12-22T19:00:00", "match": "matched", "reason": None,
          "executionId": 41, "dbStartedAt": "2026-12-22T19:00:00", "dbFinishedAt": "2026-12-22T20:00:00",
          "etl": {"status": "success", "evidence": "execution_logger"},
          "gateway": {"status": "failed", "evidence": "execution_logger"},
          "inconsistent": False, "timeZone": "America/Sao_Paulo", "windowSeconds": 180}


class FakePortal(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        shared = self.server.shared
        shared["path"] = self.path
        shared["authorization"] = self.headers.get("Authorization")
        shared["payload"] = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if shared.get("redirect"):
            self.send_response(302)
            self.send_header("Location", "http://example.test/steal")
            self.end_headers()
            return
        response = json.dumps({"accepted": True, "runId": "run-41", "verification": "confirmed", "replay": False}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(response)))
        self.end_headers()
        self.wfile.write(response)


class SenderTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), FakePortal)
        self.server.shared = {}
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.endpoint = f"http://127.0.0.1:{self.server.server_port}/api/pipelines/agent/reconciliation"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_sends_sanitized_result_with_dedicated_key(self):
        response = send_reconciliation(RESULT, self.endpoint, KEY, allow_local_http=True)
        self.assertEqual(response, {"accepted": True, "runId": "run-41", "replay": False})
        self.assertEqual(self.server.shared["path"], "/api/pipelines/agent/reconciliation?tenantId=TEST")
        self.assertEqual(self.server.shared["authorization"], "Bearer " + KEY)
        self.assertEqual(self.server.shared["payload"], RESULT)

    def test_fixture_unknown_and_external_http_never_send(self):
        for change in ({"source": "sqlite_fixture"}, {"match": "unknown"}):
            with self.assertRaises(ValueError):
                send_reconciliation({**RESULT, **change}, self.endpoint, KEY, allow_local_http=True)
        with self.assertRaises(ValueError):
            send_reconciliation(RESULT, "http://example.test/api/pipelines/agent/reconciliation", KEY, allow_local_http=True)
        self.assertEqual(self.server.shared, {})

    def test_redirect_is_blocked_without_leaking_key(self):
        self.server.shared["redirect"] = True
        with self.assertRaises(ReconciliationSendError) as caught:
            send_reconciliation(RESULT, self.endpoint, KEY, allow_local_http=True)
        self.assertNotIn(KEY, str(caught.exception))
