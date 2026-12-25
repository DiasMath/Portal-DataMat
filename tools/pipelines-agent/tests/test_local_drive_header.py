"""Native Drive Sheet header tests: all Google calls use injected fakes."""
from __future__ import annotations

import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from local_drive_header import parse_allowlist, read_header
from source_header_probe import HeaderUnavailable


TENANT = "DEMO_ISOLADA"
SOURCE = "Relatorio Drive"
FILE_ID = "abcdefgh1234567890XYZ"
ENTRY = {"connectionRef": "Google", "objectRef": "Relatorio", "googleFileRef": "arquivo_demo",
         "spreadsheetId": FILE_ID, "sheetRange": "Dados!A:D", "credentialRef": ".secrets/google_credentials.json"}


class DriveHeaderTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.allowed = parse_allowlist(json.dumps({TENANT: {SOURCE: ENTRY}}))

    def tearDown(self):
        self.temp.cleanup()

    def test_native_sheet_reads_only_first_row_and_returns_field_names(self):
        seen = []

        def metadata(file_id, info):
            seen.append(("metadata", file_id, info))
            return {"id": file_id, "mimeType": "application/vnd.google-apps.spreadsheet"}

        def values(file_id, cell_range, info):
            seen.append(("values", file_id, cell_range, info))
            return {"values": [["Data", "Meta"]]}

        result = read_header(self.root, TENANT, SOURCE, self.allowed, fetch_metadata=metadata,
                             fetch_values=values, credential_loader=lambda *_: {"fake": True},
                             captured_at="2030-01-01T00:00:00.000Z")
        self.assertEqual(result["fields"], ["Data", "Meta"])
        self.assertEqual(result["sourceType"], "google_drive")
        self.assertEqual(result["evidence"], "drive_header")
        self.assertFalse(result["complete"])
        self.assertEqual(seen[1][2], "Dados!A1:D1")
        self.assertNotIn("spreadsheetId", result)
        self.assertNotIn("credentialRef", result)

    def test_binary_stops_before_values_and_cross_tenant_stops_before_metadata(self):
        value_calls = []

        def values(*args):
            value_calls.append(args)
            return {"values": [["Data"]]}

        with self.assertRaises(HeaderUnavailable) as context:
            read_header(self.root, TENANT, SOURCE, self.allowed,
                fetch_metadata=lambda file_id, info: {"id": file_id, "mimeType": "text/csv"},
                fetch_values=values, credential_loader=lambda *_: {})
        self.assertEqual(context.exception.code, "DRIVE_BINARY_HEADER_UNAVAILABLE")
        self.assertEqual(value_calls, [])
        with self.assertRaises(HeaderUnavailable):
            read_header(self.root, "OUTRO", SOURCE, self.allowed,
                fetch_metadata=lambda *_: self.fail("no metadata request"),
                fetch_values=values, credential_loader=lambda *_: self.fail("no credentials"))

    def test_revoked_file_or_formula_header_fails_closed(self):
        for status in (403, 404):
            with self.subTest(status=status), self.assertRaises(HeaderUnavailable) as context:
                read_header(self.root, TENANT, SOURCE, self.allowed,
                    fetch_metadata=lambda *_: (_ for _ in ()).throw(ValueError(f"HTTP {status}")),
                    fetch_values=lambda *_: self.fail("no values"), credential_loader=lambda *_: {})
            self.assertEqual(context.exception.code, "SOURCE_UNAVAILABLE")
        with self.assertRaises(HeaderUnavailable):
            read_header(self.root, TENANT, SOURCE, self.allowed,
                fetch_metadata=lambda file_id, _: {"id": file_id, "mimeType": "application/vnd.google-apps.spreadsheet"},
                fetch_values=lambda *_: {"values": [["=A2"]]}, credential_loader=lambda *_: {})

    def test_allowlist_closes_ids_ranges_and_secret_refs(self):
        for changed in [
            {**ENTRY, "spreadsheetId": "../other"},
            {**ENTRY, "sheetRange": "Dados!A:ZZZ"},
            {**ENTRY, "credentialRef": "other.json"},
            {**ENTRY, "url": "https://example.test"},
        ]:
            with self.assertRaises(ValueError):
                parse_allowlist(json.dumps({TENANT: {SOURCE: changed}}))


if __name__ == "__main__":
    unittest.main()
