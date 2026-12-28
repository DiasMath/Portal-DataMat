from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import types
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from local_api_preview import (PreviewError, SafeGet, _apply_runtime_params, _safe_error_code,
                               _draft_job_and_mapping, _origin,
                               _pinned_https_get, _sample,
                               read_job_and_mapping, run_preview)


class FakeResponse:
    status_code = 200
    headers = {"Content-Length": "19"}

    def __init__(self, payload=b'{"data":[{"id":1}]}', status=200, headers=None):
        self.payload = payload
        self.status_code = status
        self.headers = headers or {"Content-Length": str(len(payload))}
        self.closed = False

    def iter_content(self, chunk_size):
        yield self.payload

    def close(self):
        self.closed = True


class FakeSession:
    def __init__(self, response=None):
        self.response = response or FakeResponse()
        self.calls = []

    def __call__(self, host, ip, target, headers, timeout):
        self.calls.append((host, ip, target, headers, timeout))
        return self.response


class StaticConfigurationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        pipeline = self.root / "tenants" / "TEST" / "pipelines"
        pipeline.mkdir(parents=True)
        (self.root / "tenants" / "TEST" / "config").mkdir()
        (self.root / ".env").write_text("API_BASE_URL=https://api.example.test/v3\n", encoding="utf-8")
        (self.root / "tenants" / "TEST" / "config" / ".env").write_text("X=1\n", encoding="utf-8")
        (pipeline / "jobs.py").write_text(
            "PAGING={'mode':'page','page_param':'page','size_param':'size','size':20}\n"
            "JOBS=[Job(name='Existing API',type='api',map_id='map_test',endpoint='items',"
            "auth={'kind':'none'},paging=PAGING,data_path='data')]\n", encoding="utf-8")
        (pipeline / "mappings.py").write_text(
            "MAPPINGS={'map_test':MappingSpec(src_to_tgt={'id':'Id'},key_cols=['Id'])}\n", encoding="utf-8")

    def tearDown(self):
        self.temp.cleanup()

    def test_static_job_and_mapping_without_importing_tenant_code(self):
        job, mapping = read_job_and_mapping(self.root, "TEST", "Existing API")
        self.assertEqual(job.endpoint, "items")
        self.assertEqual(job.paging["size"], 20)
        self.assertEqual(mapping.src_to_tgt, {"id": "Id"})

    def test_dynamic_expressions_fail_closed(self):
        jobs = self.root / "tenants" / "TEST" / "pipelines" / "jobs.py"
        jobs.write_text("JOBS=[Job(name='Existing API',type='api',map_id='map_test',endpoint=side_effect())]\n")
        with self.assertRaises(PreviewError) as context:
            read_job_and_mapping(self.root, "TEST", "Existing API")
        self.assertEqual(context.exception.code, "CONFIG_UNSUPPORTED")

    def test_non_api_job_is_rejected(self):
        jobs = self.root / "tenants" / "TEST" / "pipelines" / "jobs.py"
        jobs.write_text("JOBS=[Job(name='Existing API',type='db',map_id='map_test')]\n")
        with self.assertRaises(PreviewError) as context:
            read_job_and_mapping(self.root, "TEST", "Existing API")
        self.assertEqual(context.exception.code, "JOB_NOT_API")

    def test_incremental_dates_are_applied_without_running_tenant_code(self):
        job = types.SimpleNamespace(params={"fixed": 1}, incremental_config={
            "enabled": True, "days_to_load": 7, "date_param_start": "from",
            "date_param_end": "to", "date_format": "dd/mm/yyyy"})
        _apply_runtime_params(job, datetime(2026, 12, 20))
        self.assertEqual(job.params, {"fixed": 1, "from": "13/12/2026", "to": "20/12/2026"})

    def test_tenant_auth_cannot_be_sent_to_another_allowed_host(self):
        (self.root / "core").mkdir()
        (self.root / "core" / "datamat.py").write_text("# fixture\n")
        config = {"jobName": "New API", "baseUrl": "https://other.example.test/v3",
                  "endpointPath": "items", "authKind": "api_key"}
        with self.assertRaises(PreviewError) as context:
            _draft_job_and_mapping(self.root, "TEST", config, "probe")
        self.assertEqual(context.exception.code, "AUTH_ORIGIN_DENIED")


class NetworkGuardTests(unittest.TestCase):
    PUBLIC_DNS = lambda self, *args, **kwargs: [(None, None, None, None, ("8.8.8.8", 443))]

    def test_wrapped_guard_error_keeps_only_its_safe_code(self):
        try:
            try:
                raise PreviewError("UPSTREAM_RATE_LIMITED")
            except PreviewError as cause:
                raise RuntimeError("private upstream response") from cause
        except RuntimeError as wrapper:
            self.assertEqual(_safe_error_code(wrapper), "UPSTREAM_RATE_LIMITED")
            self.assertEqual(_safe_error_code(RuntimeError("private upstream response")), "PREVIEW_UNAVAILABLE")

    def test_origin_requires_explicit_https_host_allowlist(self):
        self.assertEqual(_origin("https://api.example.test/v3", "api.example.test"), ("api.example.test", "/v3"))
        for url in ("http://api.example.test/v3", "https://127.0.0.1/v3",
                    "https://other.example.test/v3", "https://u:p@api.example.test/v3"):
            with self.assertRaises(PreviewError):
                _origin(url, "api.example.test")

    def test_get_blocks_cross_host_and_redirects(self):
        session = FakeSession()
        safe = SafeGet("api.example.test", "/v3", transport=session, resolver=self.PUBLIC_DNS)
        with self.assertRaises(PreviewError):
            safe("https://evil.example.test/v3/items", headers={}, params={}, timeout=3)
        self.assertEqual(session.calls, [])
        session.response = FakeResponse(status=302, headers={"Location": "https://evil.example.test"})
        with self.assertRaises(PreviewError) as context:
            safe("https://api.example.test/v3/items", headers={}, params={}, timeout=3)
        self.assertEqual(context.exception.code, "REDIRECT_DENIED")
        self.assertEqual(session.calls[0][1], "8.8.8.8")
        self.assertEqual(session.calls[0][2], "/v3/items")

    def test_get_blocks_private_dns_and_large_response(self):
        session = FakeSession()
        safe = SafeGet("api.example.test", "/v3", transport=session,
                       resolver=lambda *args, **kwargs: [(None, None, None, None, ("127.0.0.1", 443))])
        with self.assertRaises(PreviewError) as context:
            safe("https://api.example.test/v3/items", headers={}, params={}, timeout=3)
        self.assertEqual(context.exception.code, "ORIGIN_DENIED")
        self.assertEqual(session.calls, [])
        session.response = FakeResponse(payload=b"x" * (512 * 1024 + 1))
        safe = SafeGet("api.example.test", "/v3", transport=session, resolver=self.PUBLIC_DNS)
        with self.assertRaises(PreviewError) as context:
            safe("https://api.example.test/v3/items", headers={}, params={}, timeout=3)
        self.assertEqual(context.exception.code, "RESPONSE_TOO_LARGE")

    def test_upstream_status_is_classified_without_response_body(self):
        expected = {401: "UPSTREAM_UNAUTHORIZED", 403: "UPSTREAM_FORBIDDEN",
                    404: "UPSTREAM_NOT_FOUND", 429: "UPSTREAM_RATE_LIMITED",
                    500: "UPSTREAM_UNAVAILABLE", 400: "UPSTREAM_BAD_REQUEST"}
        for status, code in expected.items():
            with self.subTest(status=status):
                session = FakeSession(FakeResponse(payload=b'{"secret":"do not expose"}', status=status))
                safe = SafeGet("api.example.test", "/v3", transport=session, resolver=self.PUBLIC_DNS)
                with self.assertRaises(PreviewError) as context:
                    safe("https://api.example.test/v3/items", headers={}, params={}, timeout=3)
                self.assertEqual(context.exception.code, code)
                self.assertNotIn("secret", str(context.exception))
                self.assertTrue(session.response.closed)

    def test_request_budget_fails_before_another_network_call(self):
        session = FakeSession()
        safe = SafeGet("api.example.test", "/v3", transport=session, resolver=self.PUBLIC_DNS)
        safe.requests = 25
        with self.assertRaises(PreviewError) as context:
            safe("https://api.example.test/v3/items", headers={}, params={}, timeout=3)
        self.assertEqual(context.exception.code, "BUDGET_EXCEEDED")
        self.assertEqual(session.calls, [])

    def test_reduced_request_budget_counts_gets_and_blocks_before_next_call(self):
        session = FakeSession()
        safe = SafeGet("api.example.test", "/v3", transport=session, resolver=self.PUBLIC_DNS,
                       request_budget=2)
        safe("https://api.example.test/v3/items", headers={}, params={}, timeout=3)
        safe("https://api.example.test/v3/items", headers={}, params={}, timeout=3)
        with self.assertRaises(PreviewError) as context:
            safe("https://api.example.test/v3/items", headers={}, params={}, timeout=3)
        self.assertEqual(context.exception.code, "BUDGET_EXCEEDED")
        self.assertEqual(safe.requests, 2)
        self.assertEqual(len(session.calls), 2)
        for bad in (0, 26, 1.5, True):
            with self.assertRaises(PreviewError):
                SafeGet("api.example.test", "/v3", request_budget=bad)

    def test_dns_rebinding_uses_first_public_address_only(self):
        lookups = []

        def rebinding_dns(*args, **kwargs):
            lookups.append(1)
            address = "8.8.8.8" if len(lookups) == 1 else "127.0.0.1"
            return [(None, None, None, None, (address, 443))]

        transport = FakeSession()
        safe = SafeGet("api.example.test", "/v3", transport=transport, resolver=rebinding_dns)
        safe("https://api.example.test/v3/items", headers={}, params={}, timeout=3)
        self.assertEqual(len(lookups), 1)
        self.assertEqual(transport.calls[0][1], "8.8.8.8")
        self.assertNotIn("127.0.0.1", repr(transport.calls))

    def test_pinned_transport_connects_numeric_ip_with_hostname_tls(self):
        from unittest.mock import MagicMock
        raw = MagicMock()
        tls = MagicMock()
        context = MagicMock()
        context.wrap_socket.return_value = tls
        connection = MagicMock()
        connection.getresponse.return_value.status = 200
        connection.getresponse.return_value.getheader.return_value = "2"
        with patch("local_api_preview.socket.socket", return_value=raw), \
                patch("local_api_preview.ssl.create_default_context", return_value=context), \
                patch("local_api_preview.http.client.HTTPConnection", return_value=connection):
            response = _pinned_https_get("api.example.test", "8.8.8.8", "/v3/items", {}, 4)
        raw.connect.assert_called_once_with(("8.8.8.8", 443))
        context.wrap_socket.assert_called_once_with(raw, server_hostname="api.example.test")
        connection.request.assert_called_once_with(
            "GET", "/v3/items", headers={"Host": "api.example.test", "Connection": "close"})
        response.close()


class WorkerTests(StaticConfigurationTests):
    PUBLIC_DNS = staticmethod(lambda *args, **kwargs: [(None, None, None, None, ("8.8.8.8", 443))])

    @staticmethod
    def fake_py_modules():
        core = types.ModuleType("core")
        core.__path__ = []
        adapters = types.ModuleType("core.adapters")
        adapters.__path__ = []
        api = types.ModuleType("core.adapters.api_adapter")
        datamat = types.ModuleType("core.datamat")

        class FakeAdapter:
            def __init__(self, **kwargs):
                self.full_endpoint_url = kwargs["base_url"].rstrip("/") + "/" + kwargs["endpoint"]
                self._http_get = kwargs["_http_get"]
                self._main_rate_limiter = None
                self.base_params = kwargs.get("params") or {}

            def _get_first_page_params(self, params):
                return params

            def _make_request(self, url, params, _limiter):
                return self._http_get(url, headers={}, params=params, timeout=3)

            def extract_raw(self):
                return self._make_request(self.full_endpoint_url, self.base_params, None).json()["data"]

        class FakeDataMat:
            def run_etl_job_extract_only(self, adapter, _job, mapping):
                import pandas as pd
                return pd.DataFrame(adapter.extract_raw()).rename(columns=mapping.src_to_tgt)

            def _normalize_data(self, raw, _mapping, _job):
                import pandas as pd
                return pd.json_normalize(raw)

        api.APISourceAdapter = FakeAdapter
        datamat.DataMat = FakeDataMat
        return {"core": core, "core.adapters": adapters,
                "core.adapters.api_adapter": api, "core.datamat": datamat}

    def test_probe_uses_fake_http_and_returns_no_cells(self):
        import importlib.util
        if importlib.util.find_spec("dotenv") is None or importlib.util.find_spec("pandas") is None:
            self.skipTest("Run integration test with the _PY virtualenv")
        with patch.dict("os.environ", {"PIPELINE_PREVIEW_ALLOWED_HOSTS": "api.example.test"}), \
                patch.dict(sys.modules, self.fake_py_modules()):
            session = FakeSession()
            result = run_preview(self.root, "TEST", "Existing API", 2, "probe", transport=session,
                                 resolver=self.PUBLIC_DNS)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["rows"], [])
        self.assertEqual(result["requestsUsed"], 1)
        self.assertEqual(len(session.calls), 1)

    def test_sample_masks_sensitive_fields_and_values(self):
        import importlib.util
        if importlib.util.find_spec("pandas") is None:
            self.skipTest("Run sample test with the _PY virtualenv")
        import pandas as pd
        columns, rows, truncated = _sample(pd.DataFrame([
            {"Id": 1, "Token": "secret", "Message": "a@example.com"},
            {"Id": 2, "Token": "secret", "Message": "safe"},
        ]), 1)
        self.assertEqual(rows[0], {"Id": 1, "Token": "[masked]", "Message": "[masked]"})
        self.assertTrue(truncated)
        self.assertEqual(len(columns), 3)

    def test_new_api_draft_returns_mapped_dataframe_with_fake_http_only(self):
        import importlib.util
        if importlib.util.find_spec("dotenv") is None or importlib.util.find_spec("pandas") is None:
            self.skipTest("Run integration test with the _PY virtualenv")
        (self.root / "core").mkdir()
        (self.root / "core" / "datamat.py").write_text("# fixture\n")
        config = {"jobName": "New API", "baseUrl": "https://api.example.test/v3",
                  "endpointPath": "items", "authKind": "none", "dataPath": "data",
                  "fields": [{"source": "id", "target": "Id"}, {"source": "token", "target": "Token"}]}
        payload = json.dumps({"data": [{"id": 1, "token": "private"}]}).encode()
        transport = FakeSession(FakeResponse(payload))
        with patch.dict("os.environ", {"PIPELINE_PREVIEW_ALLOWED_HOSTS": "api.example.test"}), \
                patch.dict(sys.modules, self.fake_py_modules()):
            result = run_preview(self.root, "TEST", "", 2, "preview", draft_config=config,
                                 transport=transport, resolver=self.PUBLIC_DNS)
        self.assertEqual(result["rows"], [{"Id": 1, "Token": "[masked]"}])
        self.assertEqual(result["rowCount"], 1)
        self.assertEqual(result["sourcePrevalidation"], {"state": "observed", "sourceFields": ["id", "token"],
                                                         "missingSource": [], "nullableTargets": []})
        self.assertEqual(len(transport.calls), 1)

    def test_preview_reports_missing_source_before_mapping_fills_null(self):
        import importlib.util
        if importlib.util.find_spec("pandas") is None:
            self.skipTest("Run with the _PY virtualenv")
        (self.root / "core").mkdir()
        (self.root / "core" / "datamat.py").write_text("# fixture\n")
        config = {"jobName": "New API", "baseUrl": "https://api.example.test/v3", "endpointPath": "items",
                  "authKind": "none", "fields": [{"source": "id", "target": "Id"},
                                                 {"source": "missing_field", "target": "Target"}]}
        transport = FakeSession(FakeResponse(b'{"data":[{"id":1}]}'))
        with patch.dict("os.environ", {"PIPELINE_PREVIEW_ALLOWED_HOSTS": "api.example.test"}), \
                patch.dict(sys.modules, self.fake_py_modules()):
            result = run_preview(self.root, "TEST", "", 1, "preview", draft_config=config,
                                 transport=transport, resolver=self.PUBLIC_DNS)
        self.assertEqual(result["sourcePrevalidation"]["missingSource"], ["missing_field"])
        self.assertEqual(result["sourcePrevalidation"]["nullableTargets"], ["Target"])
        self.assertEqual(result["sourcePrevalidation"]["state"], "observed")

    def test_new_api_draft_allows_name_and_email_query_filters_but_masks_cells(self):
        import importlib.util
        if importlib.util.find_spec("pandas") is None:
            self.skipTest("Run integration test with the _PY virtualenv")
        (self.root / "core").mkdir()
        (self.root / "core" / "datamat.py").write_text("# fixture\n")
        config = {"jobName": "New API", "baseUrl": "https://api.example.test/v3",
                  "endpointPath": "items", "authKind": "none",
                  "params": {"name": "Alice", "email": "alice@example.com"},
                  "fields": [{"source": "name", "target": "Name"}, {"source": "email", "target": "Email"}]}
        transport = FakeSession(FakeResponse(b'{"data":[{"name":"Alice","email":"alice@example.com"}]}'))
        with patch.dict("os.environ", {"PIPELINE_PREVIEW_ALLOWED_HOSTS": "api.example.test"}), \
                patch.dict(sys.modules, self.fake_py_modules()):
            result = run_preview(self.root, "TEST", "", 1, "preview", draft_config=config,
                                 transport=transport, resolver=self.PUBLIC_DNS)
        self.assertEqual(result["rows"], [{"Name": "[masked]", "Email": "[masked]"}])
        self.assertIn("name=Alice", transport.calls[0][2])
        self.assertIn("email=alice%40example.com", transport.calls[0][2])

    def test_oversized_stdin_returns_only_safe_error_code(self):
        worker = Path(__file__).resolve().parents[1] / "local_api_preview.py"
        result = subprocess.run([sys.executable, str(worker), "--root", str(self.root), "--tenant", "TEST",
                                 "--config-stdin", "--rows", "1", "--mode", "probe"],
                                input=b"x" * 16385, capture_output=True, timeout=10)
        self.assertEqual(json.loads(result.stdout), {"status": "error", "errorCode": "CONFIG_TOO_LARGE"})
        self.assertEqual(result.stderr, b"")


class ActualMappingWithFakeHttpTests(unittest.TestCase):
    def test_existing_api_mapping_without_network_or_database(self):
        root = Path(os.environ.get("DATAMAT_PY_ROOT", "D:/DATAMAT/_PY"))
        if not (root / "core" / "datamat.py").is_file():
            self.skipTest("Local _PY checkout unavailable")
        if not __import__("importlib.util").util.find_spec("pandas"):
            self.skipTest("Run with the _PY virtualenv")

        class ListingAndDetail(FakeSession):
            def __call__(self, host, ip, target, headers, timeout):
                self.calls.append((host, ip, target, headers, timeout))
                item = {"id": 7, "idCategoriaPai": 1, "descricao": "Teste", "tipo": "R", "situacao": "A"}
                return FakeResponse(json.dumps({"data": item if target.endswith("/7") else [item]}).encode())

        session = ListingAndDetail()
        with patch.dict("os.environ", {"PIPELINE_PREVIEW_ALLOWED_HOSTS": "api.example.test"}), \
                patch("local_api_preview._load_env", return_value={"API_BASE_URL": "https://api.example.test/v3"}), \
                patch("local_api_preview._auth", return_value=None):
            result = run_preview(root, "LOJAJUNTOS", "Carga STG Bling Categorias Financeiras", 1,
                                 "preview", transport=session,
                                 resolver=lambda *args, **kwargs: [(None, None, None, None, ("8.8.8.8", 443))])
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["rows"][0]["CodigoCategoriaFinanceira"], 7)
        self.assertEqual(result["rows"][0]["Descricao"], "Teste")
        self.assertEqual(result["sourcePrevalidation"]["state"], "observed")
        self.assertEqual(result["sourcePrevalidation"]["missingSource"], [])
        self.assertEqual(len(session.calls), 2)
        self.assertTrue(all(call[1] == "8.8.8.8" for call in session.calls))


if __name__ == "__main__":
    unittest.main()
