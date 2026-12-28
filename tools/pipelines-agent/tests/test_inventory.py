import json
import tempfile
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from inventory import build_inventory, main


class InventoryTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        self.pipeline = self.root / "tenants" / "TEST" / "pipelines"
        self.pipeline.mkdir(parents=True)

    def tearDown(self):
        self.folder.cleanup()

    def write(self, jobs: str, mappings: str):
        (self.pipeline / "jobs.py").write_text(jobs, encoding="utf-8")
        (self.pipeline / "mappings.py").write_text(mappings, encoding="utf-8")

    def test_manifest_exposes_only_allowlisted_metadata(self):
        self.write("JOBS = [Job(name='Orders', type=JobType.API, map_id='orders', table='stg_orders', "
                   "endpoint='https://private.example/secret', auth={'token':'private'}, params={'key':'private'})]",
                   "MAPPINGS = {'orders': MappingSpec(src_to_tgt={'source':'order_id', 'other':'password_hash', 'third': 'amount'}, "
                   "validation_rules={'secret':'private'})}")
        result = build_inventory(self.root, "TEST")
        self.assertEqual(result["counts"]["jobs"], 1)
        self.assertEqual(result["jobs"][0]["type"], "API")
        self.assertEqual(result["mappings"][0]["targetFields"], ["amount", "order_id"])
        serialized = json.dumps(result)
        for secret in ("https://private", "private", "password_hash", "validation_rules", "auth", "params"):
            self.assertNotIn(secret, serialized)

    def test_malicious_code_is_never_executed_and_dynamic_is_unavailable(self):
        marker = self.root / "executed.txt"
        self.write(f"open({str(marker)!r}, 'w').write('danger')\nJOBS = [Job(name=make_name(), type='API', map_id='orders', table='stg_orders')]",
                   "MAPPINGS = {'orders': MappingSpec(src_to_tgt={'source': dynamic_target()})}")
        result = build_inventory(self.root, "TEST")
        self.assertFalse(marker.exists())
        self.assertFalse(result["jobs"][0]["available"])
        self.assertEqual(result["jobs"][0]["dynamicFields"], ["name"])
        self.assertFalse(result["mappings"][0]["available"])

    def test_portuguese_accented_name_is_available_but_control_is_not(self):
        self.write("JOBS = [Job(name='Expedição São João', type='API', map_id='orders', table='stg_orders'), "
                   "Job(name='Nome\\nmalicioso', type='API', map_id='orders', table='stg_orders')]",
                   "MAPPINGS = {'orders': MappingSpec(src_to_tgt={'source':'order_id'})}")
        result = build_inventory(self.root, "TEST")
        self.assertTrue(result["jobs"][0]["available"])
        self.assertEqual(result["jobs"][0]["name"], "Expedição São João")
        self.assertFalse(result["jobs"][1]["available"])
        self.assertIsNone(result["jobs"][1]["name"])

    def test_tenant_traversal_and_oversize_file_are_rejected(self):
        self.write("JOBS=[]", "MAPPINGS={}")
        with self.assertRaises(ValueError):
            build_inventory(self.root, "../OTHER")
        (self.pipeline / "jobs.py").write_text("#" * (512 * 1024 + 1), encoding="utf-8")
        with self.assertRaises(ValueError):
            build_inventory(self.root, "TEST")

    def test_cli_rejects_output_inside_source_checkout(self):
        self.write("JOBS=[]", "MAPPINGS={}")
        output = self.root / "inventory.json"
        argv = ["inventory.py", "--py-root", str(self.root), "--tenant", "TEST", "--out", str(output)]
        with patch.object(sys, "argv", argv), self.assertRaises(SystemExit) as caught:
            main()
        self.assertEqual(caught.exception.code, 2)
        self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
