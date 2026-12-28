import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo

from operational_health import main


class HealthCliTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        now = datetime.now(timezone.utc)
        local = now.astimezone(ZoneInfo("America/Sao_Paulo"))
        self.inventory = {"schemaVersion": 1, "tenantId": "TEST", "jobs": [{"available": True, "name": "Pedidos"}]}
        self.snapshot = {"schemaVersion": 1, "tenantId": "TEST", "runs": [{"startedAt": local.replace(tzinfo=None).isoformat(),
                         "jobs": [{"name": "Pedidos", "durationSeconds": 2, "stages": []},
                                  {"name": "private-secret-from-log", "durationSeconds": 500}]}]}
        self.state = {"tenantId": "TEST", "lastSentAt": now.timestamp() - 10}

    def tearDown(self):
        self.folder.cleanup()

    def run_cli(self):
        paths = []
        for name, value in (("inventory", self.inventory), ("snapshot", self.snapshot), ("state", self.state)):
            path = self.root / (name + ".json")
            path.write_text(json.dumps(value), encoding="utf-8")
            paths.extend(["--" + name, str(path)])
        argv = ["operational_health.py", *paths, "--tenant", "TEST", "--time-zone", "America/Sao_Paulo"]
        out, err = io.StringIO(), io.StringIO()
        with patch.object(sys, "argv", argv), redirect_stdout(out), redirect_stderr(err), self.assertRaises(SystemExit) as caught:
            main()
        return caught.exception.code, out.getvalue(), err.getvalue()

    def test_fresh_result_is_json_without_log_secret(self):
        code, output, error = self.run_cli()
        self.assertEqual(code, 0)
        self.assertEqual(error, "")
        self.assertEqual(json.loads(output)["bridge"]["state"], "fresh")
        self.assertNotIn("private-secret", output)

    def test_unknown_time_is_warning_without_raw_value(self):
        self.snapshot["runs"][0]["startedAt"] = "private-secret-in-time"
        code, output, _ = self.run_cli()
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(output)["lastRun"]["state"], "unknown")
        self.assertNotIn("private-secret", output)

    def test_tenant_mismatch_fails_closed_without_json(self):
        self.state["tenantId"] = "OTHER"
        code, output, error = self.run_cli()
        self.assertEqual(code, 2)
        self.assertEqual(output, "")
        self.assertNotIn("OTHER", error)


if __name__ == "__main__":
    unittest.main()
