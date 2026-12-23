import contextlib
import io
import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

from schema_sender import SchemaSendError, payload_bytes, send_schema


KEY = "s" * 40
PAYLOAD = {"schemaVersion": 1, "source": "mysql_information_schema_readonly", "tenantId": "TEST",
           "capturedAt": "2026-12-23T12:00:00.000Z", "tables": [{"schema": "stg_test", "name": "Pedidos", "columns": [
               {"name": "id", "type": "bigint", "nullable": False, "ordinal": 1},
               {"name": "valor", "type": "decimal", "nullable": True, "ordinal": 2},
           ]}]}


class FakePortal(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        shared = self.server.shared
        shared["path"] = self.path
        shared["key"] = self.headers.get("Authorization")
        shared["payload"] = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if shared.get("redirect"):
            self.send_response(302)
            self.send_header("Location", "http://example.test/steal")
            self.end_headers()
            return
        response = shared.get("response", {"tenantId": "TEST", "receivedAt": "2026-12-23T12:00:01Z",
                                            "tableCount": 1, "columnCount": 2, "replay": False})
        body = json.dumps(response).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class SchemaSenderTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), FakePortal)
        self.server.shared = {}
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_port}/api/pipelines/agent/schema"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_explicit_loopback_send_checks_acknowledgement(self):
        answer = send_schema(PAYLOAD, self.url, KEY, allow_local_http=True)
        self.assertEqual(answer, {"accepted": True, "replay": False, "tableCount": 1, "columnCount": 2})
        self.assertEqual(self.server.shared["path"], "/api/pipelines/agent/schema?tenantId=TEST")
        self.assertEqual(self.server.shared["key"], "Bearer " + KEY)
        self.assertEqual(self.server.shared["payload"], PAYLOAD)
        self.assertNotIn(KEY, json.dumps(answer))

    def test_redirect_oversize_and_wrong_acknowledgement_fail_closed(self):
        self.server.shared["redirect"] = True
        with self.assertRaises(SchemaSendError) as caught:
            send_schema(PAYLOAD, self.url, KEY, allow_local_http=True)
        self.assertNotIn(KEY, str(caught.exception))
        self.server.shared.pop("redirect")
        self.server.shared["response"] = {"tenantId": "OTHER", "receivedAt": "2026-12-23T12:00:01Z",
                                          "tableCount": 1, "columnCount": 2, "replay": False}
        with self.assertRaises(SchemaSendError):
            send_schema(PAYLOAD, self.url, KEY, allow_local_http=True)
        self.server.shared["response"] = {"padding": "x" * (16 * 1024)}
        with self.assertRaises(SchemaSendError):
            send_schema(PAYLOAD, self.url, KEY, allow_local_http=True)

    def test_invalid_destination_key_or_payload_never_sends(self):
        for endpoint, allow in ((self.url, False), ("http://example.test/api/pipelines/agent/schema", True),
                                (self.url + "?token=abc", True), (self.url.replace("/schema", "/inventory"), True)):
            with self.assertRaises(ValueError):
                send_schema(PAYLOAD, endpoint, KEY, allow_local_http=allow)
        with self.assertRaises(ValueError):
            send_schema(PAYLOAD, self.url, "short", allow_local_http=True)
        with self.assertRaises(ValueError):
            send_schema({**PAYLOAD, "secret": "must-not-send"}, self.url, KEY, allow_local_http=True)
        self.assertEqual(self.server.shared, {})

    def test_contract_rejects_hidden_values_and_bad_ordinals(self):
        invalid = {**PAYLOAD, "tables": [{**PAYLOAD["tables"][0], "columns": [
            {**PAYLOAD["tables"][0]["columns"][0], "comment": "private"},
        ]}]}
        with self.assertRaises(ValueError):
            payload_bytes(invalid)
        invalid = {**PAYLOAD, "tables": [{**PAYLOAD["tables"][0], "columns": [
            {**PAYLOAD["tables"][0]["columns"][0], "ordinal": 2},
        ]}]}
        with self.assertRaises(ValueError):
            payload_bytes(invalid)

    def test_cli_key_is_only_from_env_and_stdout_is_short(self):
        from mysql_schema import main
        stdout = io.StringIO()
        stderr = io.StringIO()
        with patch.object(sys, "argv", ["mysql_schema.py", "--tenant", "TEST", "--allow", "stg_test.Pedidos",
                                       "--connect", "--send", "--endpoint", self.url, "--allow-local-http"]), \
             patch.dict(os.environ, {"PIPELINE_SCHEMA_AGENT_KEY": KEY}), \
             patch("mysql_schema.read_schema", return_value=PAYLOAD), \
             contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            self.assertEqual(main(), 0)
        self.assertEqual(json.loads(stdout.getvalue()), {"accepted": True, "replay": False, "tableCount": 1, "columnCount": 2})
        self.assertNotIn(KEY, stdout.getvalue() + stderr.getvalue())
        self.assertNotIn("columns", stdout.getvalue())


if __name__ == "__main__":
    unittest.main()
