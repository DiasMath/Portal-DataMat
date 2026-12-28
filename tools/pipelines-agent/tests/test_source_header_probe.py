from __future__ import annotations

import sys
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from source_header_probe import (HeaderUnavailable, csv_header, drive_native_sheet_header,
                                 header_only_range, sheets_header)


class LocalHeaderTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_csv_reads_only_first_line_and_never_data_row(self):
        path = self.root / "source.csv"
        path.write_bytes(b"id;Name\n1;private-value\n")
        self.assertEqual(csv_header(path, self.root), ["id", "Name"])
        path.write_text("Data Emissão;Valor Líquido;Carimbo de data/hora", encoding="utf-8")
        self.assertEqual(csv_header(path, self.root), ["Data Emissão", "Valor Líquido", "Carimbo de data/hora"])

    def test_csv_rejects_escape_and_unsupported_extension(self):
        outside = self.root.parent / "outside.csv"
        with self.assertRaises(HeaderUnavailable):
            csv_header(outside, self.root)
        workbook = self.root / "source.xlsx"
        workbook.write_bytes(b"not read")
        with self.assertRaises(HeaderUnavailable) as context:
            csv_header(workbook, self.root)
        self.assertEqual(context.exception.code, "PATH_DENIED")

    def test_oversize_or_bad_header_fails_closed(self):
        path = self.root / "source.csv"
        path.write_bytes(b"id;" + b"x" * 65536 + b"\n")
        with self.assertRaises(HeaderUnavailable):
            csv_header(path, self.root)
        path.write_bytes(b"id;id\nsecret;secret\n")
        with self.assertRaises(HeaderUnavailable) as context:
            csv_header(path, self.root)
        self.assertEqual(context.exception.code, "DUPLICATE_HEADER")

    def test_cli_outputs_only_metadata_without_path_or_row_values(self):
        path = self.root / "source.csv"
        path.write_bytes(b"id;Name\n1;private-value\n")
        worker = Path(__file__).resolve().parents[1] / "source_header_probe.py"
        result = subprocess.run([sys.executable, str(worker), "--root", str(self.root),
                                 "--relative-path", "source.csv", "--tenant", "TEST",
                                 "--source-name", "Metas Mês", "--delimiter", ";"],
                                capture_output=True, timeout=5)
        payload = json.loads(result.stdout)
        self.assertEqual(payload["status"], "ok")
        self.assertEqual(payload["observation"]["fields"], ["id", "Name"])
        self.assertEqual(payload["observation"]["sourceName"], "Metas Mês")
        self.assertNotIn("private-value", result.stdout.decode())
        self.assertNotIn(str(path), result.stdout.decode())


class GoogleHeaderTests(unittest.TestCase):
    def test_sheets_requests_exactly_one_header_row(self):
        calls = []
        def fake_fetch(source_id, range_name):
            calls.append((source_id, range_name))
            return [["id", "Data Emissão"]]
        result = sheets_header("abcdefgh1234", "'Sales Team'!A:Z", fake_fetch)
        self.assertEqual(result, ["id", "Data Emissão"])
        self.assertEqual(calls, [("abcdefgh1234", "'Sales Team'!A1:Z1")])
        self.assertEqual(header_only_range("Sheet1!B:Q"), "Sheet1!B1:Q1")

    def test_sheets_rejects_unbounded_or_data_row_range(self):
        for value in ("Sheet1!A1:Z999", "Sheet1", "Sheet1!A:Z?token=x"):
            with self.assertRaises(HeaderUnavailable):
                header_only_range(value)

    def test_drive_binary_refuses_download_and_native_sheet_uses_sheets_header(self):
        calls = []
        def binary_meta(file_id):
            calls.append("metadata")
            return {"id": file_id, "mimeType": "text/csv"}
        def fake_fetch(_source_id, _range):
            calls.append("values")
            return [["id"]]
        with self.assertRaises(HeaderUnavailable) as context:
            drive_native_sheet_header("abcdefgh1234", "Sheet1!A:Z", binary_meta, fake_fetch)
        self.assertEqual(context.exception.code, "DRIVE_BINARY_HEADER_UNAVAILABLE")
        self.assertEqual(calls, ["metadata"])
        result = drive_native_sheet_header("abcdefgh1234", "Sheet1!A:Z",
            lambda file_id: {"id": file_id, "mimeType": "application/vnd.google-apps.spreadsheet"}, fake_fetch)
        self.assertEqual(result, ["id"])


if __name__ == "__main__":
    unittest.main()
