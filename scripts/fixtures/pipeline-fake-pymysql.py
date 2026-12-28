"""In-process fake for the local SQL source HTTP harness. Never opens a socket."""

import sys
import time
from pathlib import Path


class cursors:
    class DictCursor:
        pass


class FakeCursor:
    def __init__(self):
        self.rows = []

    def execute(self, sql, params=None):
        if sql in ("SET SESSION TRANSACTION READ ONLY", "START TRANSACTION READ ONLY"):
            return
        if "FROM information_schema.COLUMNS" not in sql or not isinstance(params, tuple):
            raise RuntimeError("unexpected SQL")
        schema, table = params[:2]
        if schema != "crm" or table not in ("Pedidos", "Falha", "Lenta"):
            raise RuntimeError("table outside fake fixture")
        if table == "Falha":
            raise RuntimeError("fake metadata unavailable")
        if table == "Lenta":
            Path(sys.prefix).parent.joinpath("slow.started").write_text("started", encoding="ascii")
            time.sleep(3)
        self.rows = [dict(schema_name=schema, table_name=table, column_name="id",
                          data_type="bigint", nullable="NO", ordinal=1)]
        if table == "Pedidos":
            self.rows.append(dict(schema_name=schema, table_name=table, column_name="valor",
                                  data_type="decimal", nullable="YES", ordinal=2))

    def fetchmany(self, _size):
        result, self.rows = self.rows, []
        return result

    def close(self):
        pass


class FakeConnection:
    def cursor(self):
        return FakeCursor()

    def rollback(self):
        pass

    def close(self):
        pass


def connect(**options):
    if (options.get("host") != "localhost" or options.get("user") != "fixture_ro"
            or options.get("password") != "synthetic-fixture-only"
            or options.get("database") != "information_schema"):
        raise RuntimeError("unexpected fake connection")
    return FakeConnection()
