import copy
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from mysql_reconcile import main, read_mysql_rows, reconcile_mysql


SNAPSHOT = {"schemaVersion": 1, "tenantId": "TEST", "runs": [{"startedAt": "2026-12-22T19:00:00", "jobs": []}]}
CONFIG = {"host": "127.0.0.1", "port": "3306", "database": "dw_test", "user": "reader", "password": "private"}
ROW = {"IdLogExecucao": 41, "IdCliente": "TEST", "DataInicio": datetime(2026, 12, 22, 19),
       "DataFim": datetime(2026, 12, 22, 20), "StatusExecucao": "OK", "StatusGateway": "ERROR"}


class FakeCursor:
    def __init__(self, rows):
        self.rows = rows
        self.calls = []
        self.closed = False

    def execute(self, statement, parameters=None):
        self.calls.append((statement, parameters))

    def fetchall(self):
        return self.rows

    def close(self):
        self.closed = True


class FakeConnection:
    def __init__(self, rows):
        self.fake_cursor = FakeCursor(rows)
        self.rolled_back = False
        self.closed = False

    def cursor(self):
        return self.fake_cursor

    def rollback(self):
        self.rolled_back = True

    def close(self):
        self.closed = True


class MysqlReconcileTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeConnection([ROW])
        self.options = None

    def connect(self, **options):
        self.options = options
        return self.db

    def test_bounded_parameterized_read_only_query(self):
        rows = read_mysql_rows(CONFIG, "TEST", "2026-12-22T19:00:00", connect=self.connect)
        self.assertEqual(rows, [ROW])
        calls = self.db.fake_cursor.calls
        self.assertEqual(calls[0][0], "SET SESSION TRANSACTION READ ONLY")
        self.assertEqual(calls[1][0], "START TRANSACTION READ ONLY")
        sql, params = calls[2]
        self.assertIn("`dw_test`.`tbInfra_LogCargaExecucao`", sql)
        self.assertNotIn("MensagemRetorno", sql)
        self.assertEqual(params[0], "TEST")
        self.assertEqual(params[3], 21)
        self.assertNotIn("TEST", sql)
        self.assertTrue(self.db.rolled_back and self.db.closed and self.db.fake_cursor.closed)
        self.assertFalse(self.options["autocommit"])

    def test_sanitized_result_keeps_etl_and_gateway_separate(self):
        result = reconcile_mysql(SNAPSHOT, CONFIG, time_zone="America/Sao_Paulo", connect=self.connect)
        self.assertEqual(result["source"], "execution_logger_readonly")
        self.assertEqual(result["timeZone"], "America/Sao_Paulo")
        self.assertEqual(result["windowSeconds"], 180)
        self.assertEqual(result["executionId"], 41)
        self.assertEqual(result["etl"]["status"], "success")
        self.assertEqual(result["gateway"]["status"], "failed")
        self.assertNotIn("private", json.dumps(result))

    def test_invalid_config_or_zone_never_connects(self):
        for config in ({**CONFIG, "database": "dw;DROP"}, {**CONFIG, "password": ""}):
            with self.assertRaises(ValueError):
                read_mysql_rows(config, "TEST", "2026-12-22T19:00:00", connect=self.connect)
        with self.assertRaises(ValueError):
            reconcile_mysql(SNAPSHOT, CONFIG, time_zone="Invalid/Zone", connect=self.connect)
        self.assertIsNone(self.options)

    def test_more_than_twenty_rows_fails_closed(self):
        self.db = FakeConnection([ROW] * 21)
        with self.assertRaises(ValueError):
            read_mysql_rows(CONFIG, "TEST", "2026-12-22T19:00:00", connect=self.connect)

    def test_remote_host_requires_verified_tls(self):
        read_mysql_rows({**CONFIG, "host": "db.example.test", "ssl_ca": "trusted-ca.pem"},
                        "TEST", "2026-12-22T19:00:00", connect=self.connect)
        self.assertTrue(self.options["ssl_verify_cert"])
        self.assertTrue(self.options["ssl_verify_identity"])
        self.assertEqual(self.options["ssl_ca"], "trusted-ca.pem")

    def test_duplicate_log_start_never_confirms(self):
        snapshot = copy.deepcopy(SNAPSHOT)
        snapshot["runs"].append(copy.deepcopy(snapshot["runs"][0]))
        result = reconcile_mysql(snapshot, CONFIG, time_zone="America/Sao_Paulo", connect=self.connect)
        self.assertEqual(result["match"], "unknown")
        self.assertEqual(result["reason"], "duplicate_log_run_start")

    def test_dst_gap_and_repeated_hour_in_log_fail_before_connection(self):
        for local_time in ("2026-03-08T02:30:00", "2026-11-01T01:30:00"):
            snapshot = copy.deepcopy(SNAPSHOT)
            snapshot["runs"][0]["startedAt"] = local_time
            result = reconcile_mysql(snapshot, CONFIG, time_zone="America/New_York", connect=self.connect)
            self.assertEqual(result["match"], "unknown")
            self.assertEqual(result["reason"], "ambiguous_or_nonexistent_local_time")
            self.assertIsNone(result["executionId"])
        self.assertIsNone(self.options)

    def test_dst_ambiguous_database_end_fails_closed(self):
        snapshot = copy.deepcopy(SNAPSHOT)
        snapshot["runs"][0]["startedAt"] = "2026-11-01T00:30:00"
        self.db = FakeConnection([{**ROW, "DataInicio": datetime(2026, 11, 1, 0, 30),
                                   "DataFim": datetime(2026, 11, 1, 1, 30)}])
        result = reconcile_mysql(snapshot, CONFIG, time_zone="America/New_York", connect=self.connect)
        self.assertEqual(result["match"], "unknown")
        self.assertEqual(result["reason"], "ambiguous_or_nonexistent_local_time")

    def test_normal_new_york_time_can_confirm(self):
        result = reconcile_mysql(SNAPSHOT, CONFIG, time_zone="America/New_York", connect=self.connect)
        self.assertEqual(result["match"], "matched")
        self.assertEqual(result["etl"]["status"], "success")

    def test_cli_requires_explicit_connect_without_calling_driver(self):
        with tempfile.TemporaryDirectory() as folder:
            snapshot = Path(folder) / "snapshot.json"
            snapshot.write_text(json.dumps(SNAPSHOT), encoding="utf-8")
            with patch.object(sys, "argv", ["mysql_reconcile.py", "--snapshot", str(snapshot), "--tenant", "TEST", "--time-zone", "America/Sao_Paulo", "--out", str(Path(folder) / "out.json")]):
                with self.assertRaises(SystemExit):
                    main()
            self.assertFalse((Path(folder) / "out.json").exists())

    def test_cli_explicit_connect_writes_only_sanitized_result(self):
        with tempfile.TemporaryDirectory() as folder:
            snapshot = Path(folder) / "snapshot.json"
            output = Path(folder) / "out.json"
            snapshot.write_text(json.dumps(SNAPSHOT), encoding="utf-8")
            env = {"PIPELINE_RO_MYSQL_" + key.upper(): value for key, value in CONFIG.items()}
            argv = ["mysql_reconcile.py", "--connect", "--snapshot", str(snapshot), "--tenant", "TEST",
                    "--time-zone", "America/Sao_Paulo", "--out", str(output)]
            with patch.object(sys, "argv", argv), patch.dict(os.environ, env), patch("mysql_reconcile.read_mysql_rows", return_value=[ROW]) as read:
                main()
            result = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(result["source"], "execution_logger_readonly")
            self.assertEqual(result["etl"]["status"], "success")
            self.assertNotIn(CONFIG["password"], output.read_text(encoding="utf-8"))
            self.assertEqual(read.call_args.args[1], "TEST")


if __name__ == "__main__":
    unittest.main()
