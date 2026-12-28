import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scheduled_monitor import _lock, run_once


class ScheduledMonitorTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        self.source = self.root / "py_checkout"
        self.source.mkdir()
        (self.source / "logs").mkdir()
        self.log = self.source / "logs" / "TEST.log"
        self.log.write_text("2026-12-22 08:00:00,000 - DataMat.Main - INFO - Iniciando execução dos jobs de STG...\n", encoding="utf-8")
        self.work = self.root / "agent"
        self.work.mkdir()
        self.options = dict(source_root=self.source, log=self.log, tenant="TEST", state=self.work / "cursor.json",
                            output=self.work / "snapshot.json", lock_path=self.work / "monitor.lock",
                            status_path=self.work / "status.json", send=False)

    def tearDown(self):
        self.folder.cleanup()

    def test_one_shot_read_only_observation_and_sanitized_status(self):
        code = run_once(**self.options)
        self.assertEqual(code, 0)
        status = json.loads(self.options["status_path"].read_text(encoding="utf-8"))
        self.assertEqual(status["state"], "observation_completed")
        self.assertNotIn("Iniciando execução", json.dumps(status))
        self.assertNotIn(str(self.log), json.dumps(status))
        self.assertTrue(self.options["state"].exists())
        self.assertTrue(self.options["output"].exists())

    def test_paths_inside_source_and_missing_send_key_are_rejected(self):
        with self.assertRaises(ValueError):
            run_once(**{**self.options, "state": self.source / "cursor.json"})
        with patch.dict(os.environ, {"PIPELINE_AGENT_KEY": "", "PIPELINE_AGENT_URL": ""}):
            with self.assertRaises(ValueError):
                run_once(**{**self.options, "send": True})

    def test_log_outside_source_logs_is_rejected(self):
        outside = self.work / "unrelated.log"
        outside.write_text("do not inspect", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "source logs"):
            run_once(**{**self.options, "log": outside})
        linked = self.source / "logs" / "linked.log"
        try:
            linked.symlink_to(outside)
        except (OSError, NotImplementedError):
            return
        with self.assertRaisesRegex(ValueError, "source logs"):
            run_once(**{**self.options, "log": linked})

    def test_second_instance_is_busy_without_running_monitor(self):
        lock = self.options["lock_path"]
        with lock.open("a+b") as handle:
            self.assertTrue(_lock(handle))
            self.assertEqual(run_once(**self.options), 3)
        status = json.loads(self.options["status_path"].read_text(encoding="utf-8"))
        self.assertEqual(status["state"], "busy")
        self.assertFalse(self.options["state"].exists())

    @unittest.skipUnless(os.name == "nt", "PowerShell task planner is Windows-only")
    def test_powershell_plan_is_dry_run_without_credentials(self):
        planner = Path(__file__).resolve().parents[1] / "Plan-MonitorTask.ps1"
        command = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(planner),
                   "-PythonExe", sys.executable, "-SourceRoot", str(self.source), "-LogPath", str(self.log),
                   "-Tenant", "TEST", "-StatePath", str(self.options["state"]),
                   "-OutputPath", str(self.options["output"]), "-LockPath", str(self.options["lock_path"]),
                   "-StatusPath", str(self.options["status_path"])]
        result = subprocess.run(command, capture_output=True, text=True, timeout=20, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        plan = json.loads(result.stdout)
        self.assertTrue(plan["dryRun"])
        self.assertEqual(plan["multipleInstances"], "IgnoreNew")
        self.assertNotIn("PIPELINE_AGENT_KEY", result.stdout)
        self.assertFalse(self.options["state"].exists())

        invalid_command = command.copy()
        invalid_command[invalid_command.index("-Tenant") + 1] = "_INVALID"
        invalid = subprocess.run(invalid_command, capture_output=True, text=True, timeout=20, check=False)
        self.assertNotEqual(invalid.returncode, 0)
        outside = self.work / "unrelated.log"
        outside.write_text("do not inspect", encoding="utf-8")
        invalid_command = command.copy()
        invalid_command[invalid_command.index("-LogPath") + 1] = str(outside)
        invalid = subprocess.run(invalid_command, capture_output=True, text=True, timeout=20, check=False)
        self.assertNotEqual(invalid.returncode, 0)


if __name__ == "__main__":
    unittest.main()
