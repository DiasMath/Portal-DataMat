import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from local_extract_inspect import inspect


class InspectTests(unittest.TestCase):
    def test_static_gate_finds_supported_and_parent_jobs_without_importing_tenant_code(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            pipeline = root / "tenants" / "DEMO" / "pipelines"
            pipeline.mkdir(parents=True)
            (pipeline / "jobs.py").write_text(
                'JOBS=[Job(name="Basic",type="api",map_id="m",endpoint="items"),'
                'Job(name="Child",type="api",map_id="m",endpoint="items/{id}",parent_sync="Basic"),'
                'Job(name="Sheets",type="google_sheets",map_id="m")]', encoding="utf-8"
            )
            (pipeline / "mappings.py").write_text('MAPPINGS={"m":MappingSpec(src_to_tgt={"id":"id"})}', encoding="utf-8")
            result = inspect(root, "DEMO", ["Basic", "Child", "Sheets"])
            self.assertEqual(result["status"], "unsupported")
            self.assertEqual(result["unsupported"], [
                {"jobName": "Child", "errorCode": "PARENT_JOB_UNSUPPORTED"},
                {"jobName": "Sheets", "errorCode": "JOB_NOT_API"},
            ])

    def test_invalid_size_rejected(self):
        self.assertEqual(inspect(Path("/tmp"), "DEMO", []), {"status": "error", "errorCode": "INVALID_REQUEST"})


if __name__ == "__main__":
    unittest.main()
