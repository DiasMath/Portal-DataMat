"""Read-only, point-in-time preflight for a future manual preview.

This never starts a pipeline. A clear observation is not a scheduler lock: the
nightly task can start immediately afterward, so an executor remains disabled
until both use a shared exclusion mechanism.
"""

from __future__ import annotations

import base64
import json
import subprocess
from typing import Callable, Mapping


MAX_OUTPUT_BYTES = 4096
PROBE_TIMEOUT_SECONDS = 10
_POWERSHELL = r"""
$ErrorActionPreference = 'Stop'
try {
    $tasks = @(Get-ScheduledTask -TaskName 'Carga BI Madrugada' -ErrorAction Stop)
    if ($tasks.Count -ne 1) {
        @{ queryComplete = $true; taskMatches = $tasks.Count; taskState = ''; processQueryComplete = $false; nightlyProcessRunning = $false; unknownProcessCommandLine = $false } | ConvertTo-Json -Compress
        exit 0
    }
    $processes = @(Get-CimInstance Win32_Process -Filter "Name LIKE 'python%' OR Name='py.exe' OR Name='pypy.exe'" -ErrorAction Stop)
    $nightly = $false
    $unknown = $false
    foreach ($process in $processes) {
        if ([string]::IsNullOrWhiteSpace($process.CommandLine)) { $unknown = $true; continue }
        $commandLine = [string]$process.CommandLine
        if ($commandLine -match '(?i)master_nightly\.py(?:["\s]|$)' -or
            $commandLine -match '(?i)(?:^|\s)-m\s+core\.master_nightly(?:\s|$)') {
            $nightly = $true
        }
    }
    @{ queryComplete = $true; taskMatches = 1; taskState = [string]$tasks[0].State; processQueryComplete = $true; nightlyProcessRunning = $nightly; unknownProcessCommandLine = $unknown } | ConvertTo-Json -Compress
} catch {
    # Do not emit exception text: it may contain paths or command lines.
    @{ queryComplete = $false; taskMatches = 0; taskState = ''; processQueryComplete = $false; nightlyProcessRunning = $false; unknownProcessCommandLine = $true } | ConvertTo-Json -Compress
}
"""


def evaluate_observation(value: object) -> dict[str, object]:
    """Return a conservative observation, never permission to execute."""
    blocked = lambda reason: {"clearAtObservation": False, "reason": reason}
    if not isinstance(value, Mapping) or value.get("queryComplete") is not True:
        return blocked("query_unavailable")
    if type(value.get("taskMatches")) is not int or value["taskMatches"] != 1:
        return blocked("task_not_unique")
    if value.get("taskState") != "Ready":
        return blocked("task_not_ready")
    if value.get("processQueryComplete") is not True or type(value.get("nightlyProcessRunning")) is not bool or type(value.get("unknownProcessCommandLine")) is not bool:
        return blocked("process_query_incomplete")
    if value["unknownProcessCommandLine"]:
        return blocked("process_command_line_unknown")
    if value["nightlyProcessRunning"]:
        return blocked("nightly_process_running")
    return {"clearAtObservation": True, "reason": "clear_now"}


def probe_once(runner: Callable = subprocess.run) -> dict[str, object]:
    """Query Task Scheduler and Python command lines without changing either."""
    encoded = base64.b64encode(_POWERSHELL.encode("utf-16le")).decode("ascii")
    try:
        result = runner(["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
                        stdin=subprocess.DEVNULL, capture_output=True, timeout=PROBE_TIMEOUT_SECONDS,
                        shell=False, check=False)
        if result.returncode != 0 or len(result.stdout) > MAX_OUTPUT_BYTES:
            return evaluate_observation(None)
        observation = json.loads(result.stdout.decode("utf-8-sig"))
        return evaluate_observation(observation)
    except (OSError, subprocess.TimeoutExpired, ValueError, UnicodeError):
        return evaluate_observation(None)


if __name__ == "__main__":
    print(json.dumps(probe_once(), separators=(",", ":")))
