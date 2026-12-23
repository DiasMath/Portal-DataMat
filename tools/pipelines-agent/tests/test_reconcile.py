import json
import io
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing, redirect_stdout
from unittest.mock import patch
from pathlib import Path

from observer import main as observer_main
from monitor import main as monitor_main
from reconcile import main, read_sqlite_fixture, reconcile_snapshot


SNAPSHOT = {"schemaVersion": 1, "tenantId": "TEST", "runs": [{"startedAt": "2026-12-22T19:00:00.000", "status": "observed", "jobs": []}]}


class ReconcileTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.path = Path(self.folder.name) / "fixture.sqlite"
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("""CREATE TABLE tbInfra_LogCargaExecucao (
                IdLogExecucao INTEGER PRIMARY KEY, IdCliente TEXT, DataInicio TEXT,
                DataFim TEXT, StatusExecucao TEXT, StatusGateway TEXT, MensagemRetorno TEXT
            )""")

    def tearDown(self):
        self.folder.cleanup()

    def insert(self, tenant="TEST", started="2026-12-22 19:00:00", ended="2026-12-22 20:00:00", status="OK", gateway="OK", message="private credential"):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("INSERT INTO tbInfra_LogCargaExecucao(IdCliente,DataInicio,DataFim,StatusExecucao,StatusGateway,MensagemRetorno) VALUES(?,?,?,?,?,?)",
                       (tenant, started, ended, status, gateway, message))

    def reconcile(self):
        rows = read_sqlite_fixture(self.path, "TEST", SNAPSHOT["runs"][0]["startedAt"])
        return reconcile_snapshot(SNAPSHOT, rows)

    def test_confirms_etl_and_gateway_separately_without_return_message(self):
        self.insert(gateway="NOT_CONFIGURED")
        result = self.reconcile()
        self.assertEqual(result["match"], "matched")
        self.assertEqual(result["executionId"], 1)
        self.assertEqual(result["etl"]["status"], "success")
        self.assertEqual(result["gateway"]["status"], "not_configured")
        self.assertNotIn("private credential", json.dumps(result))

    def test_failure_partial_and_unconfirmed_gateway(self):
        self.insert(status="PARTIAL", gateway="NOT_CHECKED")
        result = self.reconcile()
        self.assertEqual(result["etl"]["status"], "partial")
        self.assertEqual(result["gateway"]["status"], "unknown")

    def test_etl_ok_and_gateway_error_remain_separate(self):
        self.insert(status="OK", gateway="ERROR")
        result = self.reconcile()
        self.assertEqual(result["etl"]["status"], "success")
        self.assertEqual(result["gateway"]["status"], "failed")

    def test_running_row_does_not_confirm_success(self):
        self.insert(ended=None, status="RUNNING", gateway=None)
        result = self.reconcile()
        self.assertEqual(result["etl"]["status"], "unknown")
        self.assertEqual(result["gateway"]["status"], "unknown")

    def test_terminal_row_without_end_remains_unknown(self):
        self.insert(ended=None, status="OK")
        result = self.reconcile()
        self.assertEqual(result["etl"]["status"], "unknown")
        self.assertEqual(result["etl"]["evidence"], "terminal_status_without_valid_end")

    def test_ambiguous_or_foreign_rows_do_not_match(self):
        self.insert()
        self.insert(started="2026-12-22 19:00:30")
        self.insert(tenant="OTHER")
        result = self.reconcile()
        self.assertEqual(result["match"], "unknown")
        self.assertEqual(result["reason"], "ambiguous_execution_rows")
        self.assertIsNone(result["executionId"])

    def test_no_match_outside_window(self):
        self.insert(started="2026-12-22 19:04:00")
        result = self.reconcile()
        self.assertEqual(result["reason"], "no_execution_row")

    def test_database_fixture_is_read_only_and_missing_file_is_not_created(self):
        with self.assertRaises(FileNotFoundError):
            read_sqlite_fixture(self.path.with_name("missing.sqlite"), "TEST", "2026-12-22T19:00:00")
        self.assertFalse(self.path.with_name("missing.sqlite").exists())

    def test_timezone_offset_is_not_silently_discarded(self):
        self.insert()
        snapshot = {**SNAPSHOT, "runs": [{"startedAt": "2026-12-22T19:00:00-03:00"}]}
        result = reconcile_snapshot(snapshot, read_sqlite_fixture(self.path, "TEST", SNAPSHOT["runs"][0]["startedAt"]))
        self.assertEqual(result["reason"], "log_run_has_no_valid_start")

    def test_opt_in_cli_uses_only_fixture_and_writes_sanitized_result(self):
        self.insert()
        source = Path(self.folder.name) / "snapshot.json"
        output = Path(self.folder.name) / "reconciled.json"
        source.write_text(json.dumps(SNAPSHOT), encoding="utf-8")
        with patch.object(sys, "argv", ["reconcile.py", "--snapshot", str(source), "--fixture-sqlite", str(self.path), "--tenant", "TEST", "--out", str(output)]):
            with redirect_stdout(io.StringIO()):
                main()
        result = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(result["source"], "sqlite_fixture")
        self.assertEqual(result["etl"]["status"], "success")
        self.assertNotIn("private credential", output.read_text(encoding="utf-8"))

    def test_observer_fixture_integration_is_explicit(self):
        self.insert(gateway="ERROR")
        log = Path(self.folder.name) / "TEST.log"
        log.write_text("2026-12-22 19:00:00,000 - DataMat.Main - INFO - Iniciando execução dos jobs de STG...\n", encoding="utf-8")
        snapshot_out = Path(self.folder.name) / "observed.json"
        reconciled_out = Path(self.folder.name) / "reconciled.json"
        argv = ["observer.py", "--log", str(log), "--tenant", "TEST", "--out", str(snapshot_out),
                "--reconcile-fixture-sqlite", str(self.path), "--reconcile-out", str(reconciled_out)]
        with patch.object(sys, "argv", argv), redirect_stdout(io.StringIO()):
            observer_main()
        self.assertEqual(json.loads(reconciled_out.read_text(encoding="utf-8"))["gateway"]["status"], "failed")
        self.assertNotIn("reconciliation", json.loads(snapshot_out.read_text(encoding="utf-8")))

    def test_monitor_once_reconciles_fixture_without_sending(self):
        self.insert(gateway="ERROR")
        log = Path(self.folder.name) / "TEST.log"
        log.write_text("2026-12-22 19:00:00,000 - DataMat.Main - INFO - Iniciando execução dos jobs de STG...\n", encoding="utf-8")
        state = Path(self.folder.name) / "state.json"
        snapshot_out = Path(self.folder.name) / "snapshot.json"
        reconciled_out = Path(self.folder.name) / "result.json"
        argv = ["monitor.py", "--log", str(log), "--tenant", "TEST", "--state", str(state), "--out", str(snapshot_out),
                "--once", "--reconcile-fixture-sqlite", str(self.path), "--reconcile-out", str(reconciled_out)]
        with patch.object(sys, "argv", argv), redirect_stdout(io.StringIO()):
            monitor_main()
        self.assertEqual(json.loads(reconciled_out.read_text(encoding="utf-8"))["etl"]["status"], "success")
        self.assertTrue(state.exists())


if __name__ == "__main__":
    unittest.main()
