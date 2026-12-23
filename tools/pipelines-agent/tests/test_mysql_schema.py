import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from mysql_schema import allowlist_from_inventory, parse_allowlist, read_schema


CONFIG = {"host": "127.0.0.1", "port": "3306", "user": "schema_reader", "password": "not-for-output"}
ROWS = [
    {"schema_name": "stg_test", "table_name": "Pedidos", "column_name": "id", "data_type": "bigint", "nullable": "NO", "ordinal": 1},
    {"schema_name": "stg_test", "table_name": "Pedidos", "column_name": "valor", "data_type": "decimal", "nullable": "YES", "ordinal": 2},
]


class FakeCursor:
    def __init__(self, rows):
        self.rows = list(rows)
        self.calls = []
        self.closed = False

    def execute(self, statement, parameters=None):
        self.calls.append((statement, parameters))

    def fetchmany(self, limit):
        result, self.rows = self.rows[:limit], self.rows[limit:]
        return result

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


class MysqlSchemaTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeConnection(ROWS)
        self.options = None

    def connect(self, **options):
        self.options = options
        return self.db

    def test_bounded_read_only_metadata_and_no_values(self):
        payload = read_schema(CONFIG, "TEST", [("stg_test", "Pedidos")], connect=self.connect,
                              captured_at="2026-12-23T12:00:00Z")
        self.assertEqual(payload, {
            "schemaVersion": 1, "source": "mysql_information_schema_readonly", "tenantId": "TEST",
            "capturedAt": "2026-12-23T12:00:00Z", "tables": [{"schema": "stg_test", "name": "Pedidos", "columns": [
                {"name": "id", "type": "bigint", "nullable": False, "ordinal": 1},
                {"name": "valor", "type": "decimal", "nullable": True, "ordinal": 2},
            ]}],
        })
        calls = self.db.fake_cursor.calls
        self.assertEqual(calls[0][0], "SET SESSION TRANSACTION READ ONLY")
        self.assertEqual(calls[1][0], "START TRANSACTION READ ONLY")
        self.assertIn("FROM information_schema.COLUMNS", calls[2][0])
        self.assertIn("t.TABLE_TYPE='BASE TABLE'", calls[2][0])
        self.assertNotIn("Pedidos", calls[2][0])
        self.assertEqual(calls[2][1], ("stg_test", "Pedidos", 3001))
        self.assertTrue(self.db.rolled_back and self.db.closed and self.db.fake_cursor.closed)
        self.assertEqual(self.options["database"], "information_schema")
        self.assertFalse(self.options["autocommit"])
        self.assertNotIn(CONFIG["password"], json.dumps(payload))
        self.assertNotIn("column_comment", json.dumps(payload))

    def test_remote_requires_verified_tls_and_ca(self):
        with self.assertRaises(ValueError):
            read_schema({**CONFIG, "host": "db.example.test"}, "TEST", [("stg_test", "Pedidos")], connect=self.connect)
        self.assertIsNone(self.options)
        read_schema({**CONFIG, "host": "db.example.test", "ssl_ca": "trusted-ca.pem"},
                    "TEST", [("stg_test", "Pedidos")], connect=self.connect)
        self.assertTrue(self.options["ssl_verify_cert"])
        self.assertTrue(self.options["ssl_verify_identity"])
        self.assertEqual(self.options["ssl_ca"], "trusted-ca.pem")

    def test_allowlist_and_unexpected_rows_fail_closed(self):
        self.assertEqual(parse_allowlist(["stg_test.Pedidos", "stg_test.Pedidos"]), (("stg_test", "Pedidos"),))
        for entry in ("stg_test.*", "stg_test.Pedidos;DROP", "stg_test", "stg_test.Pedidos.other"):
            with self.assertRaises(ValueError):
                parse_allowlist([entry])
        with self.assertRaises(ValueError):
            parse_allowlist(["stg_test.Pedidos", "STG_TEST.pedidos"])
        self.assertIsNone(self.options)
        self.db = FakeConnection([{**ROWS[0], "table_name": "Outros"}])
        with self.assertRaises(ValueError):
            read_schema(CONFIG, "TEST", [("stg_test", "Pedidos")], connect=self.connect)
        self.assertTrue(self.db.rolled_back and self.db.closed)
        self.db = FakeConnection([{**ROWS[0], "data_type": "unsupported_custom_type"}])
        with self.assertRaises(ValueError):
            read_schema(CONFIG, "TEST", [("stg_test", "Pedidos")], connect=self.connect)
        self.db = FakeConnection([ROWS[0], {**ROWS[0], "column_name": "ID", "ordinal": 2}])
        with self.assertRaisesRegex(ValueError, "Duplicate column"):
            read_schema(CONFIG, "TEST", [("stg_test", "Pedidos")], connect=self.connect)

    def test_missing_or_oversized_table_fails_closed(self):
        self.db = FakeConnection([])
        with self.assertRaises(ValueError):
            read_schema(CONFIG, "TEST", [("stg_test", "Pedidos")], connect=self.connect)
        self.db = FakeConnection([{**ROWS[0], "column_name": f"c{index}", "ordinal": index}
                                  for index in range(1, 202)])
        with self.assertRaises(ValueError):
            read_schema(CONFIG, "TEST", [("stg_test", "Pedidos")], connect=self.connect)
        self.assertTrue(self.db.rolled_back and self.db.closed)
        self.db = FakeConnection([{**ROWS[0], "ordinal": 2}])
        with self.assertRaisesRegex(ValueError, "consecutive"):
            read_schema(CONFIG, "TEST", [("stg_test", "Pedidos")], connect=self.connect)

    def test_payload_over_128_kib_is_rejected(self):
        allowed = [("stg_test", f"Tabela{table}") for table in range(8)]
        rows = [{"schema_name": "stg_test", "table_name": f"Tabela{table}",
                 "column_name": f"coluna_{index:03d}_nome_de_campo_longo_para_teste",
                 "data_type": "varchar", "nullable": "NO", "ordinal": index}
                for table in range(8) for index in range(1, 201)]
        self.db = FakeConnection(rows)
        with self.assertRaisesRegex(ValueError, "128 KiB"):
            read_schema(CONFIG, "TEST", allowed, connect=self.connect)
        self.assertTrue(self.db.rolled_back and self.db.closed)

    def test_more_than_3000_columns_total_is_rejected(self):
        allowed = [("stg_test", f"Tabela{table}") for table in range(16)]
        rows = [{"schema_name": "stg_test", "table_name": f"Tabela{table}",
                 "column_name": f"coluna_{index}", "data_type": "int", "nullable": "NO", "ordinal": index}
                for table in range(16) for index in range(1, 201)]
        self.db = FakeConnection(rows)
        with self.assertRaisesRegex(ValueError, "count exceeds"):
            read_schema(CONFIG, "TEST", allowed, connect=self.connect)
        self.assertTrue(self.db.rolled_back and self.db.closed)

    def test_inventory_derive_only_sanitized_table_names(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "inventory.json"
            path.write_text(json.dumps({"schemaVersion": 1, "tenantId": "TEST", "jobs": [
                {"available": True, "table": "Pedidos", "url": "https://ignored.invalid"},
                {"available": True, "table": "Produtos"},
            ]}), encoding="utf-8")
            self.assertEqual(allowlist_from_inventory(path, "TEST", "stg_test"),
                             (("stg_test", "Pedidos"), ("stg_test", "Produtos")))
            with self.assertRaises(ValueError):
                allowlist_from_inventory(path, "OTHER", "stg_test")
            path.write_text(json.dumps({"schemaVersion": 1, "tenantId": "TEST", "jobs": [
                {"available": False, "table": "Pedidos"},
            ]}), encoding="utf-8")
            with self.assertRaises(ValueError):
                allowlist_from_inventory(path, "TEST", "stg_test")
            path.write_bytes(b" " * (256 * 1024 + 1))
            with self.assertRaises(ValueError):
                allowlist_from_inventory(path, "TEST", "stg_test")

    def test_cli_without_connect_does_not_open_driver(self):
        from mysql_schema import main
        with patch.object(sys, "argv", ["mysql_schema.py", "--tenant", "TEST", "--allow", "stg_test.Pedidos"]):
            with self.assertRaises(SystemExit) as raised:
                main()
        self.assertEqual(raised.exception.code, 2)

    def test_cli_driver_error_is_closed_without_secret_or_traceback(self):
        from mysql_schema import main
        stderr = io.StringIO()
        with patch.object(sys, "argv", ["mysql_schema.py", "--tenant", "TEST", "--allow", "stg_test.Pedidos", "--connect"]), \
             patch("mysql_schema.read_schema", side_effect=RuntimeError("private driver detail")), \
             contextlib.redirect_stderr(stderr):
            result = main()
        self.assertEqual(result, 2)
        self.assertNotIn("private", stderr.getvalue())
        self.assertNotIn("Traceback", stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
