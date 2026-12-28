import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from local_runner import CommandRequest, GateClosed, LocalRunner, RunnerPolicy, SYNTHETIC_MARKER, SYNTHETIC_MARKER_VALUE


FAKE_MAIN = """import pathlib, sys, time
root = pathlib.Path(__file__).resolve().parents[1]
counter = root / 'count.txt'
counter.write_text(str(int(counter.read_text() if counter.exists() else '0') + 1))
print('SECRET_FROM_STDOUT=must_not_be_stored')
print('SECRET_FROM_STDERR=must_not_be_stored', file=sys.stderr)
if '-po' in sys.argv:
    time.sleep(2)
if 'Clientes' in sys.argv:
    sys.exit(4)
"""


class LocalRunnerTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        self.project = self.root / "synthetic-project"
        (self.project / "core").mkdir(parents=True)
        (self.project / SYNTHETIC_MARKER).write_text(SYNTHETIC_MARKER_VALUE, encoding="utf-8")
        (self.project / "core" / "main.py").write_text(FAKE_MAIN, encoding="utf-8")
        self.ledger = self.root / "ledger.sqlite"
        self.now = datetime(2026, 12, 22, 12, 0, tzinfo=ZoneInfo("America/Sao_Paulo"))

    def tearDown(self):
        self.folder.cleanup()

    def policy(self, observer=lambda: False, window=(19 * 60, 23 * 60), timeout=30):
        return RunnerPolicy(
            python_executable=Path(sys.executable), project_root=self.project, ledger_path=self.ledger,
            allowed_tenants=("TEST",), allowed_jobs_by_tenant={"TEST": ("Pedidos", "Clientes")},
            nightly_observer=observer, scheduled_window=window, timeout_seconds=timeout,
        )

    def request(self, command_id="command001", mode="job_stg", job="Pedidos", rows=None, expires=None):
        return CommandRequest(command_id=command_id, mode=mode, tenant="TEST", job=job, rows=rows,
                              expires_at=expires or self.now.timestamp() + 300)

    def test_synthetic_execution_idempotency_and_no_raw_output(self):
        runner = LocalRunner(self.policy())
        request = self.request()
        result = runner.submit(request, now=self.now)
        self.assertEqual(result.state, "finished")
        self.assertEqual(result.outcome, "synthetic_exit_0")
        self.assertEqual(result.exit_code, 0)
        self.assertEqual(runner.submit(request, now=self.now + timedelta(minutes=8)), result)
        self.assertEqual((self.project / "count.txt").read_text(), "1")
        self.assertNotIn(b"SECRET_FROM_STDOUT", self.ledger.read_bytes())
        self.assertNotIn(b"SECRET_FROM_STDERR", self.ledger.read_bytes())

    def test_nonzero_is_finished_but_not_declared_etl_success(self):
        runner = LocalRunner(self.policy())
        result = runner.submit(self.request(job="Clientes"), now=self.now)
        self.assertEqual(result.state, "finished")
        self.assertEqual(result.outcome, "synthetic_nonzero")
        self.assertEqual(result.exit_code, 4)

    def test_expiry_and_command_id_conflict(self):
        runner = LocalRunner(self.policy())
        with self.assertRaises(GateClosed):
            runner.submit(self.request(expires=self.now.timestamp() - 1), now=self.now)
        runner.submit(self.request(), now=self.now)
        with self.assertRaises(ValueError):
            runner.submit(self.request(job="Clientes"), now=self.now)

    def test_nightly_process_and_schedule_gates_fail_closed(self):
        with self.assertRaises(GateClosed):
            LocalRunner(self.policy(observer=lambda: True)).submit(self.request(), now=self.now)
        with self.assertRaises(GateClosed):
            LocalRunner(self.policy(window=(11 * 60, 13 * 60))).submit(self.request(), now=self.now)
        with self.assertRaises(GateClosed):
            LocalRunner(self.policy(observer=None)).submit(self.request(), now=self.now)
        with self.assertRaises(GateClosed):
            LocalRunner(self.policy(observer=lambda: (_ for _ in ()).throw(OSError()))).submit(self.request(), now=self.now)

    def test_real_execution_is_blocked_even_for_full_flow(self):
        runner = LocalRunner(self.policy())
        with self.assertRaises(GateClosed):
            runner.submit(self.request(mode="flow_full", job=None), synthetic=False, now=self.now)
        self.assertFalse((self.project / "count.txt").exists())

    def test_started_callback_precedes_process_and_failed_ack_blocks_it(self):
        runner = LocalRunner(self.policy())
        seen = []
        def on_started():
            seen.append(runner.lookup("command001").state)
            self.assertFalse((self.project / "count.txt").exists())
        result = runner.submit(self.request(), now=self.now, on_started=on_started)
        self.assertEqual(seen, ["started"])
        self.assertEqual(result.state, "finished")

        other = LocalRunner(self.policy())
        def failed_ack():
            raise OSError("network")
        result = other.submit(self.request(command_id="command002"), now=self.now, on_started=failed_ack)
        self.assertEqual(result.state, "unknown")
        self.assertEqual(result.outcome, "interrupted")
        self.assertEqual((self.project / "count.txt").read_text(), "1")

    def test_timeout_becomes_unknown_and_blocks_new_command(self):
        runner = LocalRunner(self.policy(timeout=1))
        result = runner.submit(self.request(mode="procedures_only", job=None), now=self.now)
        self.assertEqual(result.state, "unknown")
        self.assertEqual(result.outcome, "timeout_or_launch_uncertain")
        with self.assertRaises(GateClosed):
            runner.submit(self.request(command_id="command002"), now=self.now)

    def test_restart_marks_inflight_command_unknown(self):
        runner = LocalRunner(self.policy())
        runner.submit(self.request(), now=self.now)
        with closing(sqlite3.connect(self.ledger)) as db, db:
            db.execute("UPDATE commands SET state='started' WHERE command_id='command001'")
        recovered = LocalRunner(self.policy())
        self.assertEqual(recovered.lookup("command001").state, "unknown")
        with self.assertRaises(GateClosed):
            recovered.submit(self.request(command_id="command002"), now=self.now)

    def test_unmarked_project_and_ledger_inside_project_are_rejected(self):
        (self.project / SYNTHETIC_MARKER).unlink()
        with self.assertRaises(GateClosed):
            LocalRunner(self.policy())
        (self.project / SYNTHETIC_MARKER).write_text(SYNTHETIC_MARKER_VALUE, encoding="utf-8")
        policy = self.policy()
        from dataclasses import replace
        with self.assertRaises(ValueError):
            LocalRunner(replace(policy, ledger_path=self.project / "ledger.sqlite"))
        protected = self.root / "_PY"
        protected.mkdir()
        with self.assertRaises(ValueError):
            LocalRunner(replace(policy, ledger_path=protected / "ledger.sqlite"))


if __name__ == "__main__":
    unittest.main()
