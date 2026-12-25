import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from local_sql_source_metadata import parse_allowlist, read_source_metadata


DRAFT = {"tenantId": "DEMO", "kind": "source", "name": "Pedidos SQL",
         "config": {"type": "database", "connectionRef": "OLTP_RO", "objectRef": "oltp.pedidos"}}
ALLOW = parse_allowlist('{"DEMO":{"Pedidos SQL":{"connectionRef":"OLTP_RO","table":"oltp.pedidos"}}}')
CONFIG = {"host": "127.0.0.1", "port": "3306", "user": "source_reader", "password": "never-output"}
ROWS = [{"schema_name": "oltp", "table_name": "pedidos", "column_name": "id", "data_type": "bigint", "nullable": "NO", "ordinal": 1},
        {"schema_name": "oltp", "table_name": "pedidos", "column_name": "total", "data_type": "decimal", "nullable": "YES", "ordinal": 2}]


class Cursor:
    def __init__(self):
        self.rows = list(ROWS)
        self.calls = []

    def execute(self, statement, params=None):
        self.calls.append((statement, params))

    def fetchmany(self, size):
        batch, self.rows = self.rows[:size], self.rows[size:]
        return batch

    def close(self):
        pass


class Connection:
    def __init__(self):
        self.cursor_obj = Cursor()
        self.rolled_back = False
        self.closed = False

    def cursor(self):
        return self.cursor_obj

    def rollback(self):
        self.rolled_back = True

    def close(self):
        self.closed = True


class SqlSourceMetadataTests(unittest.TestCase):
    def setUp(self):
        self.db = Connection()
        self.options = None

    def connect(self, **options):
        self.options = options
        return self.db

    def test_reads_only_allowlisted_column_metadata(self):
        result = read_source_metadata(DRAFT, ALLOW, CONFIG, connect=self.connect, captured_at="2026-12-23T12:00:00Z")
        self.assertEqual(result["table"], {"schema": "oltp", "name": "pedidos"})
        self.assertEqual([col["name"] for col in result["columns"]], ["id", "total"])
        self.assertFalse(result["complete"])
        self.assertEqual(result["evidence"], "sql_table_metadata")
        self.assertEqual(self.db.cursor_obj.calls[0][0], "SET SESSION TRANSACTION READ ONLY")
        self.assertEqual(self.db.cursor_obj.calls[1][0], "START TRANSACTION READ ONLY")
        sql, params = self.db.cursor_obj.calls[2]
        self.assertIn("information_schema.COLUMNS", sql)
        self.assertNotIn("pedidos", sql)
        self.assertEqual(params, ("oltp", "pedidos", 3001))
        self.assertTrue(self.db.rolled_back and self.db.closed)
        self.assertNotIn(CONFIG["password"], json.dumps(result))

    def test_rejects_query_and_table_or_connection_changes_before_connect(self):
        for draft in [
            {**DRAFT, "config": {**DRAFT["config"], "queryRef": "SELECT * FROM users"}},
            {**DRAFT, "config": {**DRAFT["config"], "objectRef": "oltp.users"}},
            {**DRAFT, "config": {**DRAFT["config"], "connectionRef": "OTHER"}},
            {**DRAFT, "tenantId": "OTHER"},
        ]:
            with self.assertRaises(ValueError):
                read_source_metadata(draft, ALLOW, CONFIG, connect=self.connect)
        self.assertIsNone(self.options)

    def test_allowlist_rejects_sql_and_wildcards(self):
        for raw in [
            '{"DEMO":{"Pedidos SQL":{"connectionRef":"OLTP_RO","table":"oltp.*"}}}',
            '{"DEMO":{"Pedidos SQL":{"connectionRef":"OLTP_RO","table":"oltp.pedidos;DROP"}}}',
            '{"DEMO":{"Pedidos SQL":{"connectionRef":"OLTP_RO","table":"oltp.pedidos","password":"x"}}}',
        ]:
            with self.assertRaises(ValueError):
                parse_allowlist(raw)


if __name__ == "__main__":
    unittest.main()
