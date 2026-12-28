"""Parent/child API preview tests use the real local mapping code, fake HTTP only."""
from __future__ import annotations

import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from local_api_preview import PreviewError, _safe_error_code, parent_preview_kind, read_job_and_mapping, run_preview
from local_extract_inspect import inspect


ROOT = Path(os.environ.get("DATAMAT_PY_ROOT", "D:/DATAMAT/_PY"))
TENANT = "LOJAJUNTOS"
MODULES = "Carga STG Bling Módulos Situações"
STOCK = "Carga STG Bling Saldo Produtos"


class FakeResponse:
    status_code = 200

    def __init__(self, value):
        self.body = json.dumps(value).encode()
        self.headers = {"Content-Length": str(len(self.body))}

    def iter_content(self, chunk_size):
        del chunk_size
        yield self.body

    def close(self):
        pass


class Transport:
    def __init__(self, payloads):
        self.payloads = payloads
        self.calls = []

    def __call__(self, host, ip, target, headers, timeout):
        self.calls.append(target)
        path = target.split("?", 1)[0]
        if path not in self.payloads:
            raise AssertionError("Unexpected URL in fake transport")
        return FakeResponse(self.payloads[path])


@unittest.skipUnless((ROOT / "core" / "datamat.py").is_file(), "Local _PY checkout unavailable")
class ParentPreviewTests(unittest.TestCase):
    DNS = staticmethod(lambda *args, **kwargs: [(None, None, None, None, ("8.8.8.8", 443))])

    def execute(self, job_name, transport, rows=2, mode="preview", request_budget=25):
        with patch.dict(os.environ, {"PIPELINE_PREVIEW_ALLOWED_HOSTS": "api.example.test"}), \
                patch("local_api_preview._load_env", return_value={"API_BASE_URL": "https://api.example.test/v3"}), \
                patch("local_api_preview._auth", return_value=None):
            return run_preview(ROOT, TENANT, job_name, rows, mode,
                               transport=transport, resolver=self.DNS, request_budget=request_budget)

    def test_both_existing_jobs_pass_static_gate(self):
        result = inspect(ROOT, TENANT, [MODULES, STOCK])
        self.assertEqual(result, {"status": "ok", "unsupported": []})
        modules, mapping = read_job_and_mapping(ROOT, TENANT, MODULES)
        self.assertEqual(parent_preview_kind(TENANT, modules, mapping), "url")
        stock, mapping = read_job_and_mapping(ROOT, TENANT, STOCK)
        self.assertEqual(parent_preview_kind(TENANT, stock, mapping), "param")

    def test_configuration_or_mapping_drift_is_rejected_before_network(self):
        modules, mapping = read_job_and_mapping(ROOT, TENANT, MODULES)
        modules.paging = {**modules.paging, "size": 200}
        with self.assertRaises(PreviewError):
            parent_preview_kind(TENANT, modules, mapping)
        modules, mapping = read_job_and_mapping(ROOT, TENANT, MODULES)
        mapping.src_to_tgt = {**mapping.src_to_tgt, "extra": "Extra"}
        with self.assertRaises(PreviewError):
            parent_preview_kind(TENANT, modules, mapping)

    def test_module_children_inherit_parent_fields_with_bounded_gets(self):
        transport = Transport({
            "/v3/situacoes/modulos": {"data": [{"id": 10, "nome": "Financeiro", "descricao": "Mod"}, {"id": 11, "nome": "Estoque", "descricao": "Outro"}]},
            "/v3/situacoes/modulos/10": {"data": [{"id": 101, "nome": "Aberto", "idHerdado": None}]},
            "/v3/situacoes/modulos/11": {"data": [{"id": 102, "nome": "Fechado", "idHerdado": None}]},
        })
        result = self.execute(MODULES, transport)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["rowCount"], 2)
        self.assertTrue(result["truncated"])
        self.assertEqual(result["coverage"], {"parentsObserved": 2, "parentsQueried": 2,
                                              "childRequests": 2, "childrenObserved": 2, "partial": True})
        self.assertEqual(result["rows"][0]["CodModuloSituacao"], 10)
        self.assertEqual(result["rows"][0]["NomeModulo"], "[masked]")
        self.assertEqual(len(transport.calls), 3)
        self.assertTrue(transport.calls[0].endswith("limite=2") or "limite=2" in transport.calls[0])

    def test_stock_batch_checks_child_parent_and_maps_nested_id(self):
        transport = Transport({
            "/v3/produtos": {"data": [{"id": 10}, {"id": 11}]},
            "/v3/estoques/saldos": {"data": [
                {"produto": {"id": 10}, "saldoFisicoTotal": 4, "saldoVirtualTotal": 5},
                {"produto": {"id": 11}, "saldoFisicoTotal": 6, "saldoVirtualTotal": 7}]},
        })
        result = self.execute(STOCK, transport)
        self.assertEqual(result["rowCount"], 2)
        self.assertEqual(result["rows"][0]["CodProduto"], 10)
        self.assertEqual(result["coverage"], {"parentsObserved": 2, "parentsQueried": 2,
                                              "childRequests": 1, "childrenObserved": 2, "partial": True})
        self.assertEqual(len(transport.calls), 2)
        self.assertIn("idsProdutos%5B%5D=10", transport.calls[1])
        self.assertIn("idsProdutos%5B%5D=11", transport.calls[1])

    def test_one_parent_page_and_global_child_limit_are_reported_as_partial(self):
        transport = Transport({
            "/v3/situacoes/modulos": {"data": [{"id": index, "nome": "Modulo", "descricao": "X"}
                                                   for index in range(1, 26)]},
            "/v3/situacoes/modulos/1": {"data": [{"id": index + 100, "nome": "Situação", "idHerdado": None}
                                                       for index in range(30)]},
        })
        result = self.execute(MODULES, transport, rows=20)
        self.assertEqual(result["rowCount"], 20)
        self.assertEqual(result["coverage"], {"parentsObserved": 25, "parentsQueried": 1,
                                              "childRequests": 1, "childrenObserved": 30, "partial": True})
        self.assertTrue(result["truncated"])
        self.assertEqual(len(transport.calls), 2)

    def test_bad_parent_id_or_out_of_batch_child_fails_closed(self):
        bad_id = Transport({"/v3/situacoes/modulos": {"data": [{"id": "../../other"}]}})
        with self.assertRaises(Exception):
            self.execute(MODULES, bad_id)
        self.assertEqual(len(bad_id.calls), 1)
        wrong_child = Transport({"/v3/produtos": {"data": [{"id": 10}]},
                                 "/v3/estoques/saldos": {"data": [{"produto": {"id": 99}, "saldoFisicoTotal": 1}]}})
        with self.assertRaises(Exception):
            self.execute(STOCK, wrong_child)
        self.assertEqual(len(wrong_child.calls), 2)

    def test_parent_probe_reads_only_one_small_parent_page(self):
        transport = Transport({"/v3/produtos": {"data": []}})
        result = self.execute(STOCK, transport, rows=1, mode="probe")
        self.assertEqual(result["rows"], [])
        self.assertNotIn("coverage", result)
        self.assertEqual(len(transport.calls), 1)
        self.assertIn("limite=1", transport.calls[0])

    def test_parent_child_respects_reduced_request_budget_before_child_get(self):
        transport = Transport({"/v3/situacoes/modulos": {"data": [{"id": 10, "nome": "Modulo"}]}})
        with self.assertRaises(Exception) as context:
            self.execute(MODULES, transport, rows=1, request_budget=1)
        self.assertEqual(_safe_error_code(context.exception), "BUDGET_EXCEEDED")
        self.assertEqual(len(transport.calls), 1)


if __name__ == "__main__":
    unittest.main()
