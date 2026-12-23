import tempfile
import sys
import io
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from log_parser import LogResetError
from monitor import MAX_ARCHIVES, PipelineMonitor, log_segments, main as monitor_main


def line(time, message, logger="DataMat.TEST_DW"):
    return f"2026-12-22 {time},000 - {logger} - INFO - {message}\n"


START = line("08:00:00", "Iniciando execução dos jobs de STG...", "DataMat.Main")
JOB = line("08:00:01", "[Pedidos] Iniciando job...")
TOTAL = line("08:00:03", "[Pedidos] Tempo total do job: 2.0s")
SUMMARY = line("08:00:04", "📊 RESUMO FINAL DA CARGA PARA O CLIENTE: TEST", "core.datamat")


class MonitorTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        root = Path(self.folder.name)
        self.log = root / "TEST.log"
        self.state = root / "monitor_state.json"
        self.output = root / "snapshot.json"

    def tearDown(self):
        self.folder.cleanup()

    def test_once_send_failure_exits_nonzero(self):
        self.log.write_text(START, encoding="utf-8")
        argv = ["monitor.py", "--log", str(self.log), "--tenant", "TEST", "--state", str(self.state),
                "--out", str(self.output), "--once", "--send"]
        with patch.object(sys, "argv", argv), patch.dict("os.environ", {"PIPELINE_AGENT_URL": "", "PIPELINE_AGENT_KEY": ""}):
            with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as caught:
                monitor_main()
        self.assertEqual(caught.exception.code, 2)

    def test_last_started_stage_survives_monitor_restart(self):
        extraction = line("08:00:02", "[Pedidos] Extraindo dados brutos...")
        self.log.write_text(START + JOB + extraction, encoding="utf-8")
        first = PipelineMonitor(self.log, "TEST", self.state)
        observed = first.parser.snapshot()["runs"][0]["jobs"][0]["lastStageStarted"]
        self.assertEqual(observed, {"stage": "extraction", "startedAt": "2026-12-22T08:00:02.000"})
        restarted = PipelineMonitor(self.log, "TEST", self.state)
        self.assertEqual(restarted.parser.snapshot()["runs"][0]["jobs"][0]["lastStageStarted"], observed)

    def test_replays_rotated_segment_into_current_run(self):
        archive = self.log.with_name(self.log.name + ".1")
        archive.write_text(START + JOB, encoding="utf-8")
        self.log.write_text(TOTAL + SUMMARY, encoding="utf-8")
        monitor = PipelineMonitor(self.log, "TEST", self.state)
        snapshot, changed = monitor.poll()
        self.assertFalse(changed)
        self.assertEqual(snapshot["runs"][0]["jobs"][0]["status"], "succeeded")
        self.assertEqual(snapshot["runs"][0]["status"], "observed")
        self.assertEqual(snapshot["runs"][0]["jobs"][0]["durationSeconds"], 2.0)

    def test_rotation_replays_tail_then_resumes_from_persisted_cursor(self):
        self.log.write_text(START + JOB, encoding="utf-8")
        monitor = PipelineMonitor(self.log, "TEST", self.state)
        archive = self.log.with_name(self.log.name + ".1")
        self.log.rename(archive)
        with archive.open("a", encoding="utf-8") as handle:
            handle.write(TOTAL + SUMMARY)
        self.log.write_text(line("09:00:00", "Iniciando execução dos jobs de STG...", "DataMat.Main"), encoding="utf-8")
        snapshot, changed = monitor.poll()
        self.assertTrue(changed)
        self.assertEqual(snapshot["runs"][0]["status"], "running")
        self.assertEqual(monitor.parser.runs[-2].jobs[0].status, "succeeded")
        monitor.save()

        restarted = PipelineMonitor(self.log, "TEST", self.state)
        with self.log.open("a", encoding="utf-8") as handle:
            handle.write(line("09:00:01", "[Clientes] Iniciando job..."))
        snapshot, changed = restarted.poll()
        self.assertTrue(changed)
        self.assertEqual(snapshot["runs"][0]["jobs"][0]["name"], "Clientes")
        self.assertEqual(snapshot["runs"][0]["jobs"][0]["status"], "running")

    def test_truncation_without_archive_stops_instead_of_fabricating_result(self):
        self.log.write_text(START + JOB, encoding="utf-8")
        monitor = PipelineMonitor(self.log, "TEST", self.state)
        self.log.write_text("short\n", encoding="utf-8")
        with self.assertRaises(LogResetError):
            monitor.poll()
        self.assertEqual(monitor.parser.runs[-1].jobs[0].status, "running")

    def test_archive_gap_blocks_startup(self):
        self.log.write_text(START, encoding="utf-8")
        self.log.with_name(self.log.name + ".1").write_text(START, encoding="utf-8")
        self.log.with_name(self.log.name + ".3").write_text(START, encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "gap"):
            PipelineMonitor(self.log, "TEST", self.state)
        self.assertFalse(self.state.exists())

    def test_startup_caps_replay_to_newest_numbered_archives(self):
        self.log.write_text(START, encoding="utf-8")
        for number in range(1, MAX_ARCHIVES + 2):
            self.log.with_name(self.log.name + f".{number}").write_text(START, encoding="utf-8")
        segments = log_segments(self.log)
        self.assertEqual(len(segments), MAX_ARCHIVES + 1)
        self.assertEqual(segments[0].name, self.log.name + f".{MAX_ARCHIVES}")
        self.assertEqual(segments[-1], self.log)

    def test_changed_run_sends_immediately_and_unchanged_run_heartbeats(self):
        self.log.write_text(START + JOB, encoding="utf-8")
        monitor = PipelineMonitor(self.log, "TEST", self.state)
        snapshot, _ = monitor.poll()
        with patch("monitor.send_snapshot", return_value={"accepted": True}) as sender:
            self.assertTrue(monitor.dispatch(snapshot, send=True, output=self.output, heartbeat_seconds=120, now=1000))
            self.assertFalse(monitor.dispatch(snapshot, send=True, output=self.output, heartbeat_seconds=120, now=1050))
            self.assertFalse(monitor.dispatch(snapshot, send=True, output=self.output, heartbeat_seconds=120, now=1121))
        self.assertEqual(sender.call_count, 2)
        self.assertEqual(monitor.last_sent_at, 1121)
        self.assertEqual(self.output.read_text(encoding="utf-8").count("Pedidos"), 1)

    def test_failed_send_retries_without_advancing_heartbeat(self):
        self.log.write_text(START + JOB, encoding="utf-8")
        monitor = PipelineMonitor(self.log, "TEST", self.state)
        snapshot, _ = monitor.poll()
        with patch("monitor.send_snapshot", side_effect=RuntimeError("network")):
            with self.assertRaises(RuntimeError):
                monitor.dispatch(snapshot, send=True, output=self.output, heartbeat_seconds=120, now=1000)
        self.assertEqual(monitor.last_sent_at, 0)
        self.assertIsNone(monitor.last_sent_hash)


if __name__ == "__main__":
    unittest.main()
