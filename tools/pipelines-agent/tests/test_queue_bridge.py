import json
import io
import os
import sys
import tempfile
import threading
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo
from unittest.mock import patch

from local_runner import LocalRunner, RunnerPolicy, SYNTHETIC_MARKER, SYNTHETIC_MARKER_VALUE
from queue_bridge import QueueClient, QueueError, main, poll_once


KEY = "k" * 40
LEASE = "l" * 43


class FakeQueue(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def _respond(self, status, body, extra=None):
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        for name, value in (extra or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        shared = self.server.shared
        shared["requests"].append(("GET", self.path, self.headers.get("Authorization")))
        if shared.get("redirect"):
            self.send_response(302)
            self.send_header("Location", "http://example.test/steal")
            self.end_headers()
            return
        self._respond(200, {"command": shared["command"]})

    def do_POST(self):
        shared = self.server.shared
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))) or b"{}")
        shared["requests"].append(("POST", self.path, self.headers.get("Authorization")))
        if self.path.split("?")[0].endswith("/claim"):
            self._respond(200, {"state": "claimed", "leaseToken": LEASE})
            return
        shared["events"].append((body, self.headers.get("X-Command-Lease")))
        if body.get("state") == "started" and shared.get("fail_started"):
            self._respond(500, {"error": "synthetic failure"})
            return
        self._respond(200, {"state": body["state"]})


class QueueBridgeTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        self.project = self.root / "synthetic"
        (self.project / "core").mkdir(parents=True)
        (self.project / SYNTHETIC_MARKER).write_text(SYNTHETIC_MARKER_VALUE, encoding="utf-8")
        (self.project / "core" / "main.py").write_text("from pathlib import Path\np=Path(__file__).resolve().parents[1]/'count.txt'\np.write_text(str(int(p.read_text() if p.exists() else '0')+1))\n", encoding="utf-8")
        now = datetime.now(ZoneInfo("America/Sao_Paulo"))
        minute = now.hour * 60 + now.minute
        window = ((minute + 2) % 1440, (minute + 3) % 1440)
        self.window = window
        policy = RunnerPolicy(Path(sys.executable), self.project, self.root / "ledger.sqlite", ("TEST",), {"TEST": ("Pedidos",)}, lambda: False, window)
        self.runner = LocalRunner(policy)
        expiry = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat().replace("+00:00", "Z")
        self.shared = {"command": {"id": "command001", "tenantId": "TEST", "mode": "job_stg", "executionMode": "synthetic", "job": "Pedidos", "rows": None, "expiresAt": expiry}, "events": [], "requests": []}
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), FakeQueue)
        self.server.shared = self.shared
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.client = QueueClient(f"http://127.0.0.1:{self.server.server_port}/api/pipelines/agent/commands", "TEST", KEY, allow_local_http=True)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.folder.cleanup()

    def test_synthetic_bridge_rejects_real_preview_before_claim(self):
        self.shared["command"]["executionMode"] = "preview_real"
        with self.assertRaises(QueueError):
            self.client.poll()
        self.assertFalse(any(request[0] == "POST" for request in self.shared["requests"]))

    def test_synthetic_bridge_rejects_missing_execution_mode_before_claim(self):
        del self.shared["command"]["executionMode"]
        with self.assertRaises(QueueError):
            self.client.poll()
        self.assertFalse(any(request[0] == "POST" for request in self.shared["requests"]))

    def test_poll_claim_started_finished_and_duplicate_does_not_rerun(self):
        self.assertEqual(poll_once(self.client, self.runner), "command001")
        self.assertEqual([event[0]["state"] for event in self.shared["events"]], ["started", "finished"])
        self.assertTrue(all(event[1] == LEASE for event in self.shared["events"]))
        self.assertTrue(all(request[2] == "Bearer " + KEY for request in self.shared["requests"]))
        self.assertEqual((self.project / "count.txt").read_text(), "1")
        self.assertEqual(poll_once(self.client, self.runner), "command001")
        self.assertEqual((self.project / "count.txt").read_text(), "1")

    def test_empty_poll_and_cross_tenant_command_do_not_claim(self):
        self.shared["command"] = None
        self.assertIsNone(poll_once(self.client, self.runner))
        self.shared["command"] = {"id": "command001", "tenantId": "OTHER", "mode": "job_stg", "expiresAt": "2026-12-22T00:00:00Z"}
        with self.assertRaises(QueueError):
            poll_once(self.client, self.runner)
        self.assertFalse(any(path.split("?")[0].endswith("/claim") for _, path, _ in self.shared["requests"]))

    def test_started_event_failure_prevents_process_and_marks_unknown(self):
        self.shared["fail_started"] = True
        poll_once(self.client, self.runner)
        self.assertFalse((self.project / "count.txt").exists())
        self.assertEqual(self.runner.lookup("command001").state, "unknown")
        self.assertEqual([event[0]["state"] for event in self.shared["events"]], ["started", "unknown"])

    def test_expired_command_is_rejected_without_execution(self):
        self.shared["command"]["expiresAt"] = "2020-01-01T00:00:00Z"
        poll_once(self.client, self.runner)
        self.assertFalse((self.project / "count.txt").exists())
        self.assertEqual(self.shared["events"][-1][0], {"state": "rejected", "outcome": "gate_closed"})

    def test_invalid_plan_is_rejected_before_ledger(self):
        self.shared["command"]["job"] = "UnknownJob"
        poll_once(self.client, self.runner)
        self.assertIsNone(self.runner.lookup("command001"))
        self.assertEqual(self.shared["events"][-1][0], {"state": "rejected", "outcome": "invalid_plan"})
        self.assertFalse((self.project / "count.txt").exists())

    def test_existing_unknown_ledger_is_not_rejected_on_repeat(self):
        self.shared["fail_started"] = True
        poll_once(self.client, self.runner)
        self.shared["fail_started"] = False
        poll_once(self.client, self.runner)
        self.assertEqual(self.runner.lookup("command001").state, "unknown")
        self.assertEqual(self.shared["events"][-1][0], {"state": "unknown", "outcome": "interrupted"})
        self.assertFalse((self.project / "count.txt").exists())

    def test_redirect_and_non_loopback_http_are_rejected(self):
        self.shared["redirect"] = True
        with self.assertRaises(QueueError):
            self.client.poll()
        with self.assertRaises(ValueError):
            QueueClient("http://example.test/api/pipelines/agent/commands", "TEST", KEY, allow_local_http=True)

    def test_once_cli_reads_trusted_file_and_environment_key(self):
        allowlist = self.root / "jobs.json"
        allowlist.write_text(json.dumps({"tenantId": "TEST", "jobs": ["Pedidos"]}), encoding="utf-8")
        argv = ["queue_bridge.py", "--once", "--tenant", "TEST", "--endpoint", f"http://127.0.0.1:{self.server.server_port}/api/pipelines/agent/commands",
                "--synthetic-project", str(self.project), "--ledger", str(self.root / "ledger.sqlite"),
                "--jobs-allowlist-file", str(allowlist), "--nightly-active-marker", str(self.root / "nightly.active"),
                "--blocked-start", f"{self.window[0] // 60:02d}:{self.window[0] % 60:02d}",
                "--blocked-end", f"{self.window[1] // 60:02d}:{self.window[1] % 60:02d}", "--allow-local-http"]
        with patch.object(sys, "argv", argv), patch.dict(os.environ, {"PIPELINE_COMMAND_AGENT_KEY": KEY}):
            output = io.StringIO()
            with redirect_stdout(output):
                main()
        self.assertIn("Synthetic command state: finished", output.getvalue())
        self.assertNotIn(KEY, output.getvalue())
        self.assertEqual((self.project / "count.txt").read_text(), "1")

    def test_once_cli_blocks_when_nightly_marker_exists(self):
        allowlist = self.root / "jobs.json"
        allowlist.write_text(json.dumps({"tenantId": "TEST", "jobs": ["Pedidos"]}), encoding="utf-8")
        marker = self.root / "nightly.active"
        marker.write_text("active", encoding="utf-8")
        argv = ["queue_bridge.py", "--once", "--tenant", "TEST", "--endpoint", f"http://127.0.0.1:{self.server.server_port}/api/pipelines/agent/commands",
                "--synthetic-project", str(self.project), "--ledger", str(self.root / "ledger.sqlite"),
                "--jobs-allowlist-file", str(allowlist), "--nightly-active-marker", str(marker),
                "--blocked-start", f"{self.window[0] // 60:02d}:{self.window[0] % 60:02d}",
                "--blocked-end", f"{self.window[1] // 60:02d}:{self.window[1] % 60:02d}", "--allow-local-http"]
        with patch.object(sys, "argv", argv), patch.dict(os.environ, {"PIPELINE_COMMAND_AGENT_KEY": KEY}):
            output = io.StringIO()
            with redirect_stdout(output):
                main()
        self.assertIn("rejected", output.getvalue())
        self.assertIsNone(self.runner.lookup("command001"))
        self.assertEqual(self.shared["events"][-1][0], {"state": "rejected", "outcome": "gate_closed"})
        self.assertFalse((self.project / "count.txt").exists())


if __name__ == "__main__":
    unittest.main()
