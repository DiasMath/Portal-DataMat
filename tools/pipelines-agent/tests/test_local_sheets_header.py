import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from local_sheets_header import _values_url, first_row_range, parse_allowlist, read_header


SHEET_ID = "12345678901234567890"
SOURCE = "Metas Vendedor"
ALLOW = parse_allowlist(json.dumps({"DEMO": {SOURCE: {"jobName": "Meta job", "spreadsheetId": SHEET_ID,
                                                  "sheetRange": "MetaVendedor!A:D", "credentialRef": ".secrets/google_credentials.json"}}}))


class SheetsHeaderTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        pipeline = self.root / "tenants" / "DEMO" / "pipelines"
        pipeline.mkdir(parents=True)
        (pipeline / "jobs.py").write_text(
            'GOOGLE_AUTH_CONFIG={"kind":"service_account","credentials_path":".secrets/google_credentials.json"}\n'
            f'JOBS=[Job(name="Meta job",type="google_sheets",spreadsheet_id="{SHEET_ID}",'
            'sheet_range="MetaVendedor!A:D",auth=GOOGLE_AUTH_CONFIG,map_id="m")]', encoding="utf-8"
        )
        (pipeline / "mappings.py").write_text(
            'MAPPINGS={"m":MappingSpec(src_to_tgt={"Data":"Data","Vendedor":"Vendedor","Meta":"Valor"})}', encoding="utf-8"
        )
        secret_dir = self.root / ".secrets"
        secret_dir.mkdir()
        (secret_dir / "google_credentials.json").write_text(json.dumps({
            "type": "service_account", "token_uri": "https://oauth2.googleapis.com/token",
            "client_email": "test@demo.iam.gserviceaccount.com", "private_key": "test-key-never-output",
        }), encoding="utf-8")

    def tearDown(self):
        self.folder.cleanup()

    def test_only_header_row_and_readonly_metadata_are_returned(self):
        calls = []

        def fake_fetcher(spreadsheet_id, header_range, credential_info):
            calls.append((spreadsheet_id, header_range, credential_info["token_uri"]))
            return {"values": [["Carimbo de data/hora", "Data", "Vendedor", "Meta"]]}

        result = read_header(self.root, "DEMO", SOURCE, ALLOW, fetcher=fake_fetcher, captured_at="2026-12-23T12:00:00Z")
        self.assertEqual(calls, [(SHEET_ID, "MetaVendedor!A1:D1", "https://oauth2.googleapis.com/token")])
        self.assertEqual(result["fields"], ["Carimbo de data/hora", "Data", "Vendedor", "Meta"])
        self.assertEqual(result["missingSource"], [])
        self.assertEqual(result["mappingState"], "observed")
        self.assertFalse(result["complete"])
        serialized = json.dumps(result)
        self.assertNotIn(SHEET_ID, serialized)
        self.assertNotIn("test-key-never-output", serialized)

    def test_discrepant_job_and_second_row_are_rejected(self):
        calls = []
        wrong = parse_allowlist(json.dumps({"DEMO": {SOURCE: {**ALLOW[("DEMO", SOURCE)], "spreadsheetId": "98765432109876543210"}}}))
        with self.assertRaises(ValueError):
            read_header(self.root, "DEMO", SOURCE, wrong, fetcher=lambda *args: calls.append(args))
        self.assertEqual(calls, [])
        with self.assertRaises(ValueError):
            read_header(self.root, "DEMO", SOURCE, ALLOW,
                        fetcher=lambda *args: {"values": [["Data"], ["private row"]]})

    def test_missing_mapping_column_and_invalid_header(self):
        result = read_header(self.root, "DEMO", SOURCE, ALLOW,
                             fetcher=lambda *args: {"values": [["Data", "Vendedor"]]})
        self.assertEqual(result["missingSource"], ["Meta"])
        unicode_result = read_header(self.root, "DEMO", SOURCE, ALLOW,
                                     fetcher=lambda *args: {"values": [["Data", "Nome Vendedor", "Mês"]]})
        self.assertEqual(unicode_result["fields"], ["Data", "Nome Vendedor", "Mês"])
        self.assertEqual(unicode_result["missingSource"], ["Vendedor", "Meta"])
        for values in [[["Data", "Data"]], [["Data", ""]], [["Data", 123]], [["=A2", "Data"]]]:
            with self.assertRaises(ValueError):
                read_header(self.root, "DEMO", SOURCE, ALLOW, fetcher=lambda *args: {"values": values})

    def test_range_and_allowlist_reject_extensions(self):
        self.assertEqual(first_row_range("MetaVendedor!A:D"), ("MetaVendedor!A1:D1", 4))
        self.assertEqual(first_row_range("My Custom Sheet!A:D"), ("'My Custom Sheet'!A1:D1", 4))
        self.assertTrue(_values_url(SHEET_ID, "MetaVendedor!A1:D1", "FORMULA").endswith("valueRenderOption=FORMULA"))
        with self.assertRaises(ValueError):
            _values_url(SHEET_ID, "MetaVendedor!A1:D1", "UNFORMATTED_VALUE")
        for value in ["MetaVendedor!A:AZ", "MetaVendedor!D:A", "MetaVendedor!A2:D9", "MetaVendedor!A1:D99999999", "MetaVendedor!A:D;DROP"]:
            with self.assertRaises(ValueError):
                first_row_range(value)
        for value in [
            {**ALLOW[("DEMO", SOURCE)], "credentialRef": "../other.json"},
            {**ALLOW[("DEMO", SOURCE)], "sheetRange": "MetaVendedor!A:ZZZ"},
        ]:
            with self.assertRaises(ValueError):
                parse_allowlist(json.dumps({"DEMO": {SOURCE: value}}))


if __name__ == "__main__":
    unittest.main()
