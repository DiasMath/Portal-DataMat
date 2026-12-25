import json
import sys
import tempfile
import unittest
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from local_api_preview import PreviewError
from local_sheets_header import parse_allowlist
from local_sheets_preview import _preview_ranges, run_preview


SOURCE = "Fonte Carga STG File Metas Vendedor"
SHEET_ID = "12345678901234567890"
ALLOW = parse_allowlist(json.dumps({"DEMO": {SOURCE: {"jobName": "Carga STG File Metas Vendedor",
                                                    "spreadsheetId": SHEET_ID, "sheetRange": "MetaVendedor!A:D",
                                                    "credentialRef": ".secrets/google_credentials.json"}}}))
HEADER = ["Carimbo de data/hora", "Data", "Vendedor", "Meta"]


class SheetsPreviewTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        pipeline = self.root / "tenants" / "DEMO" / "pipelines"
        pipeline.mkdir(parents=True)
        (pipeline / "jobs.py").write_text(
            'GOOGLE_AUTH_CONFIG={"kind":"service_account","credentials_path":".secrets/google_credentials.json"}\n'
            f'JOBS=[Job(name="Carga STG File Metas Vendedor",type="google_sheets",spreadsheet_id="{SHEET_ID}",'
            'sheet_range="MetaVendedor!A:D",auth=GOOGLE_AUTH_CONFIG,map_id="m")]', encoding="utf-8"
        )
        (pipeline / "mappings.py").write_text(
            'MAPPINGS={"m":MappingSpec(src_to_tgt={"Data":"Data","Vendedor":"Vendedor","Meta":"Valor"},'
            'key_cols=["Data","Vendedor","Valor"])}', encoding="utf-8"
        )
        secret_dir = self.root / ".secrets"
        secret_dir.mkdir()
        (secret_dir / "google_credentials.json").write_text(json.dumps({
            "type": "service_account", "token_uri": "https://oauth2.googleapis.com/token",
            "client_email": "test@demo.iam.gserviceaccount.com", "private_key": "fake-key-never-output",
        }), encoding="utf-8")

    def tearDown(self):
        self.folder.cleanup()

    @staticmethod
    def transform(root, job, mapping, fields, values):
        frame = pd.DataFrame(values, columns=fields)
        return frame[list(mapping.src_to_tgt)].rename(columns=mapping.src_to_tgt)

    def test_three_bounded_requests_and_mapped_dataframe_only(self):
        calls = []

        def fetcher(sheet_id, a1_range, credentials, *, value_render_option="FORMULA"):
            calls.append((sheet_id, a1_range, value_render_option))
            if a1_range == "MetaVendedor!A1:D1":
                return {"values": [HEADER]}
            return {"values": [["2026-01-01 10:00", "2026-01-01", f"V{index}", str(index)] for index in range(5)]}

        before = {str(path) for path in self.root.rglob("*")}
        imported_before = "core.datamat" in sys.modules
        result = run_preview(self.root, "DEMO", SOURCE, 5, ALLOW, fetcher=fetcher)
        self.assertEqual("core.datamat" in sys.modules, imported_before)
        after = {str(path) for path in self.root.rglob("*")}
        self.assertEqual(before, after)
        self.assertEqual(calls, [(SHEET_ID, "MetaVendedor!A1:D1", "FORMULA"),
                                 (SHEET_ID, "MetaVendedor!A2:D6", "FORMULA"),
                                 (SHEET_ID, "MetaVendedor!A2:D6", "FORMATTED_VALUE")])
        self.assertEqual([column["name"] for column in result["columns"]], ["Data", "Vendedor", "Valor"])
        self.assertEqual(result["rowCount"], 5)
        self.assertTrue(result["truncated"])
        self.assertEqual(result["sourcePrevalidation"]["sourceFields"], HEADER)
        self.assertNotIn(SHEET_ID, json.dumps(result))
        self.assertNotIn("fake-key-never-output", json.dumps(result))
        self.assertNotIn("Carimbo de data/hora", result["rows"][0])

    def test_formula_header_and_missing_mapping_stop_before_data_request(self):
        calls = []

        def formula_fetcher(*args, **kwargs):
            calls.append(args)
            return {"values": [["=A2", "Data", "Vendedor", "Meta"]]}

        with self.assertRaises(ValueError):
            run_preview(self.root, "DEMO", SOURCE, 5, ALLOW, fetcher=formula_fetcher, transformer=self.transform)
        self.assertEqual(len(calls), 1)
        calls.clear()
        with self.assertRaises(PreviewError) as error:
            run_preview(self.root, "DEMO", SOURCE, 5, ALLOW,
                        fetcher=lambda *args, **kwargs: calls.append(args) or {"values": [["Data", "Vendedor"]]},
                        transformer=self.transform)
        self.assertEqual(error.exception.code, "MAPPING_SOURCE_MISSING")
        self.assertEqual(len(calls), 1)

    def test_formula_data_is_rejected_before_formatted_fetch(self):
        calls = []

        def fetcher(_id, a1_range, _credentials, *, value_render_option="FORMULA"):
            calls.append((a1_range, value_render_option))
            if a1_range == "MetaVendedor!A1:D1":
                return {"values": [HEADER]}
            return {"values": [["x", "2026-01-01", "V1", "=SUM(A1:A5)"]]}

        with self.assertRaises(PreviewError) as error:
            run_preview(self.root, "DEMO", SOURCE, 5, ALLOW, fetcher=fetcher)
        self.assertEqual(error.exception.code, "FORMULA_DATA_UNSUPPORTED")
        self.assertEqual(calls, [("MetaVendedor!A1:D1", "FORMULA"), ("MetaVendedor!A2:D6", "FORMULA")])

    def test_header_only_returns_mapped_empty_shape(self):
        def fetcher(_id, a1_range, _credentials, *, value_render_option="FORMULA"):
            return {"values": [HEADER]} if a1_range == "MetaVendedor!A1:D1" else {}

        result = run_preview(self.root, "DEMO", SOURCE, 3, ALLOW, fetcher=fetcher)
        self.assertEqual(result["rowCount"], 0)
        self.assertEqual([column["name"] for column in result["columns"]], ["Data", "Vendedor", "Valor"])
        self.assertFalse(result["truncated"])

    def test_limits_and_unexpected_rows_fail_closed(self):
        with self.assertRaises(ValueError):
            run_preview(self.root, "DEMO", SOURCE, 21, ALLOW, fetcher=lambda *args: self.fail("network"), transformer=self.transform)
        with self.assertRaises(ValueError):
            _preview_ranges("MetaVendedor!A2:D9", 3)
        calls = []

        def oversized_fetcher(*args, **kwargs):
            calls.append(args)
            return {"values": [HEADER]} if len(calls) == 1 else {"values": [["x"]] * 4}

        with self.assertRaises(ValueError):
            run_preview(self.root, "DEMO", SOURCE, 3, ALLOW, fetcher=oversized_fetcher, transformer=self.transform)
        self.assertEqual(len(calls), 2)


if __name__ == "__main__":
    unittest.main()
