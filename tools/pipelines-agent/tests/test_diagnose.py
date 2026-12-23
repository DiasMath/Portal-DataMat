import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from diagnose import diagnose, main
from monitor import PipelineMonitor


class DiagnoseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.log = self.root / "tenant.log"
        self.state = self.root / "cursor.json"
        self.log.write_bytes(b"synthetic log content\n")
        PipelineMonitor(self.log, "TEST", self.state)

    def tearDown(self):
        self.temp.cleanup()

    def run_check(self, **options):
        return diagnose(self.log, "TEST", self.state, time_zone="America/Sao_Paulo", **options)

    def test_healthy_cursor(self):
        result = self.run_check()
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["checks"]["logSegments"], 1)

    def test_missing_log_and_cursor(self):
        self.log.unlink()
        self.state.unlink()
        result = self.run_check()
        self.assertEqual(result["status"], "blocked")
        self.assertIn("log_missing_unreadable_or_rotated_gap", result["issues"])
        self.assertIn("cursor_not_initialized", result["warnings"])

    def test_missing_cursor_is_initializing(self):
        self.state.unlink()
        self.assertEqual(self.run_check()["status"], "initializing")

    def test_invalid_zone_endpoint_and_secret_do_not_leak(self):
        secret = "private-secret-" * 4
        result = diagnose(self.log, "TEST", self.state, time_zone="Invalid/Zone", check_send=True,
                          endpoint="http://example.test/api/pipelines/agent/snapshot", key=secret)
        self.assertEqual(result["status"], "blocked")
        self.assertIn("invalid_time_zone", result["issues"])
        self.assertIn("invalid_snapshot_endpoint", result["issues"])
        self.assertNotIn(secret, json.dumps(result))

    def test_missing_key_and_invalid_tenant_are_blocked(self):
        result = diagnose(self.log, "../OTHER", self.state, time_zone="America/Sao_Paulo",
                          check_send=True, endpoint="https://example.test/api/pipelines/agent/snapshot", key="")
        self.assertIn("invalid_tenant", result["issues"])
        self.assertIn("missing_or_invalid_agent_key", result["issues"])

    def test_cursor_mismatch_is_blocked(self):
        self.log.write_bytes(b"changed contents\n")
        self.assertIn("cursor_does_not_match_logs", self.run_check()["issues"])

    def test_truncated_state_cannot_be_ready(self):
        raw = json.loads(self.state.read_text(encoding="utf-8"))
        raw.pop("runs")
        raw.pop("linesRead")
        self.state.write_text(json.dumps(raw), encoding="utf-8")
        self.assertIn("state_missing_fields_or_unreadable", self.run_check()["issues"])

    def test_cursor_identity_mismatch_is_blocked_even_if_content_matches(self):
        raw = json.loads(self.state.read_text(encoding="utf-8"))
        raw["cursor"]["identity"][1] += 1
        self.state.write_text(json.dumps(raw), encoding="utf-8")
        self.assertIn("cursor_does_not_match_logs", self.run_check()["issues"])

    def test_symbolic_state_link_is_blocked_before_resolve(self):
        original = Path.is_symlink
        with patch.object(Path, "is_symlink", lambda path: path == self.state or original(path)):
            result = self.run_check()
        self.assertEqual(result["status"], "blocked")
        self.assertIn("state_is_symbolic_link", result["issues"])

    def test_cli_json_and_exit_code_without_secret(self):
        secret = "secret-" * 8
        argv = ["diagnose.py", "--log", str(self.log), "--tenant", "TEST", "--state", str(self.state),
                "--time-zone", "America/Sao_Paulo", "--check-send"]
        with patch.object(sys, "argv", argv), patch.dict(os.environ, {"PIPELINE_AGENT_URL": "https://example.test/api/pipelines/agent/snapshot", "PIPELINE_AGENT_KEY": secret}):
            output = io.StringIO()
            with redirect_stdout(output), self.assertRaises(SystemExit) as caught:
                main()
        self.assertEqual(caught.exception.code, 0)
        self.assertEqual(json.loads(output.getvalue())["status"], "ready")
        self.assertNotIn(secret, output.getvalue())
        self.assertNotIn("example.test", output.getvalue())
