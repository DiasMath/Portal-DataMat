"""Focused checks for the read-only draft bootstrap extractor."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tenant_bootstrap import build_manifest  # noqa: E402


class TenantBootstrapTests(unittest.TestCase):
    def test_static_extract_does_not_execute_tenant_code_or_copy_endpoint(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            pipeline = Path(directory) / "tenants" / "CLIENTE" / "pipelines"
            pipeline.mkdir(parents=True)
            (pipeline / "jobs.py").write_text(
                "raise RuntimeError('must never execute')\n"
                "PAGING = {'mode': 'page', 'page_param': 'pagina', 'size_param': 'limite', 'size': 100}\n"
                "OAUTH_CONFIG = {'kind': 'oauth2_generic', 'client_secret_env': 'SECRET_ENV'}\n"
                "JOBS = [Job(name='Carga Exemplo', map_id='map_example', type='api', "
                "db_name='DB_STG_NAME', table='stg_exemplo', endpoint='/private/endpoint', "
                "auth=OAUTH_CONFIG, paging=PAGING, params={'status': 'private-value'}, "
                "param_matrix={'situacoes[]': ['private-value']}, "
                "full_load_config={'weekday': 7, 'years': [2025, 2026]})]\n",
                encoding="utf-8",
            )
            (pipeline / "mappings.py").write_text(
                "MAPPINGS = {'map_example': MappingSpec(src_to_tgt={'id': 'id', 'name': 'name'}, "
                "key_cols=['id'], validation_rules={'id': {'nullable': False, 'unique': True}})}\n",
                encoding="utf-8",
            )
            config_dir = Path(directory) / "tenants" / "CLIENTE" / "config"
            config_dir.mkdir()
            (config_dir / "config.json").write_text('{"parametros":{"PERIODO":"private-pbi-value"}}', encoding="utf-8")
            result = build_manifest(Path(directory), "CLIENTE")
            self.assertEqual(result["counts"], {"tenant": 1, "source": 1, "job": 1, "mapping": 1})
            dumped = json.dumps(result)
            self.assertNotIn("/private/endpoint", dumped)
            self.assertNotIn("private-value", dumped)
            self.assertNotIn("private-pbi-value", dumped)
            self.assertTrue(any(gap["field"] == "pbiConfig.parametros.PERIODO" for gap in result["gaps"]))
            job = next(item for item in result["items"] if item["kind"] == "job")
            source = next(item for item in result["items"] if item["kind"] == "source")
            self.assertEqual(job["config"]["load"]["full"]["years"], [2025, 2026])
            self.assertEqual(job["config"]["load"]["full"]["weekday"], 7)
            self.assertEqual(job["config"]["api"]["paging"], {"mode": "page", "pageParam": "pagina", "sizeParam": "limite", "size": 100})
            self.assertEqual(source["config"]["authKind"], "oauth2_generic")
            self.assertEqual(len(job["config"]["api"]["paramMatrixRefs"]), 1)
            self.assertEqual(job["config"]["api"]["paramMatrixRefs"], ["situacoes[]"])
            self.assertNotIn("SECRET_ENV", dumped)

    def test_rejects_linked_tenant_path(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "tenants").mkdir()
            (root / "real").mkdir()
            try:
                (root / "tenants" / "CLIENTE").symlink_to(root / "real", target_is_directory=True)
            except OSError:
                self.skipTest("Symlinks unavailable")
            with self.assertRaises(ValueError):
                build_manifest(root, "CLIENTE")


if __name__ == "__main__":
    unittest.main()
