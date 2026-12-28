import base64
import json
import os
import subprocess
import unittest

from nightly_gate_probe import _POWERSHELL, evaluate_observation, probe_once


SAFE = {"queryComplete": True, "taskMatches": 1, "taskState": "Ready",
        "processQueryComplete": True, "nightlyProcessRunning": False,
        "unknownProcessCommandLine": False}


class NightlyGateProbeTests(unittest.TestCase):
    def test_clear_is_only_a_point_in_time_observation(self):
        self.assertEqual(probe_once(lambda *_args, **_kwargs: subprocess.CompletedProcess([], 0, json.dumps(SAFE).encode(), b"")),
                         {"clearAtObservation": True, "reason": "clear_now"})

    def test_running_or_missing_task_blocks(self):
        self.assertEqual(evaluate_observation({**SAFE, "taskState": "Running"})["reason"], "task_not_ready")
        self.assertEqual(evaluate_observation({**SAFE, "taskState": "Disabled"})["clearAtObservation"], False)
        self.assertEqual(evaluate_observation({**SAFE, "taskMatches": 0})["reason"], "task_not_unique")
        self.assertEqual(evaluate_observation({**SAFE, "taskMatches": 2})["reason"], "task_not_unique")

    def test_running_python_or_incomplete_command_line_blocks(self):
        self.assertEqual(evaluate_observation({**SAFE, "nightlyProcessRunning": True})["reason"], "nightly_process_running")
        self.assertEqual(evaluate_observation({**SAFE, "unknownProcessCommandLine": True})["reason"], "process_command_line_unknown")
        self.assertEqual(evaluate_observation({**SAFE, "processQueryComplete": False})["reason"], "process_query_incomplete")
        self.assertEqual(evaluate_observation({**SAFE, "nightlyProcessRunning": "false"})["reason"], "process_query_incomplete")

    def test_probe_failure_or_malformed_output_fails_closed(self):
        self.assertEqual(probe_once(lambda *_args, **_kwargs: subprocess.CompletedProcess([], 1, b"", b"secret"))["reason"], "query_unavailable")
        self.assertEqual(probe_once(lambda *_args, **_kwargs: subprocess.CompletedProcess([], 0, b"not-json", b""))["clearAtObservation"], False)
        self.assertEqual(probe_once(lambda *_args, **_kwargs: subprocess.CompletedProcess([], 0, b"x" * 4097, b""))["clearAtObservation"], False)
        def timeout(*_args, **_kwargs):
            raise subprocess.TimeoutExpired("powershell.exe", 10)
        self.assertEqual(probe_once(timeout)["reason"], "query_unavailable")

    @unittest.skipUnless(os.name == "nt", "PowerShell probe is Windows-only")
    def test_powershell_detects_nightly_script_without_querying_host(self):
        fake = r"""
function Get-ScheduledTask { [CmdletBinding()] param([string]$TaskName) [pscustomobject]@{ State = 'Ready' } }
function Get-CimInstance { [CmdletBinding()] param([string]$ClassName, [string]$Filter) [pscustomobject]@{ CommandLine = 'python.exe D:\DATAMAT\_PY\core\master_nightly.py' } }
"""
        encoded = base64.b64encode((fake + _POWERSHELL).encode("utf-16le")).decode("ascii")
        result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
                                capture_output=True, timeout=10, check=False)
        self.assertEqual(result.returncode, 0)
        observed = json.loads(result.stdout.decode("utf-8-sig"))
        self.assertTrue(observed["nightlyProcessRunning"])
        self.assertEqual(evaluate_observation(observed)["reason"], "nightly_process_running")


if __name__ == "__main__":
    unittest.main()
