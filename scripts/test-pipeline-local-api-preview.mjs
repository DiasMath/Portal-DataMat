import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { LocalPreviewError, acquireLocalPreview, localPreviewConfig, normalizeLocalPreviewInput, parseLocalPreviewTenant, validateLocalPreviewResult } from "../src/lib/pipelines/local-api-preview.ts";

const config = { root: "C:\\mock", python: "python", worker: "worker", allowedJobs: ["Carga API"] };

test("prévia local só aceita job autorizado, modo de leitura e até 20 linhas", () => {
  assert.deepEqual(normalizeLocalPreviewInput({ tenantId: "CLIENTE", jobName: "Carga API", mode: "preview", rows: 20 }, config),
    { tenantId: "CLIENTE", jobName: "Carga API", mode: "preview", rows: 20 });
  assert.equal(normalizeLocalPreviewInput({ tenantId: "CLIENTE", jobName: "Carga API", mode: "probe", rows: 1 }, config).mode, "probe");
  for (const input of [
    { tenantId: "CLIENTE", jobName: "Outro", mode: "preview", rows: 1 },
    { tenantId: "CLIENTE", jobName: "Carga API", mode: "preview", rows: 0 },
    { tenantId: "CLIENTE", jobName: "Carga API", mode: "preview", rows: 21 },
    { tenantId: "CLIENTE", jobName: "Carga API", mode: "job_stg", rows: 1 },
    { tenantId: "CLIENTE", jobName: "Carga API", mode: "preview", rows: 1, url: "https://example.com" },
  ]) assert.throws(() => normalizeLocalPreviewInput(input, config), LocalPreviewError);
});

test("cliente inválido e feature desligada não preparam worker", () => {
  assert.throws(() => parseLocalPreviewTenant("../OUTRO"), LocalPreviewError);
  assert.equal(localPreviewConfig("CLIENTE", { NODE_ENV: "development", PIPELINE_LOCAL_PREVIEW_ENABLED: "no" }), null);
  assert.equal(localPreviewConfig("CLIENTE", { NODE_ENV: "production", PIPELINE_LOCAL_PREVIEW_ENABLED: "yes" }), null);
  assert.equal(localPreviewConfig("CLIENTE", { NODE_ENV: "development", PIPELINE_LOCAL_PREVIEW_ENABLED: "yes", PIPELINE_LOCAL_PREVIEW_TENANTS: "OUTRO" }), null);
  assert.equal(localPreviewConfig("CLIENTE", { NODE_ENV: "development", PIPELINE_LOCAL_PREVIEW_ENABLED: "yes", PIPELINE_LOCAL_PREVIEW_TENANTS: "CLIENTE", PIPELINE_PREVIEW_ALLOWED_HOSTS: "" }), null);
});

test("resposta do worker aceita tabela limitada e rejeita células, colunas e contagens inválidas", () => {
  const input = { tenantId: "CLIENTE", jobName: "Carga API", mode: "preview", rows: 5 };
  const valid = { status: "ok", mode: "preview", jobName: "Carga API", sourceType: "api", columns: [{ name: "id", dtype: "int64" }], rows: [{ id: 1 }], rowCount: 1, truncated: false, requestsUsed: 2, timingsMs: { total: 10, extraction: 7, mapping: 3 } };
  assert.deepEqual(validateLocalPreviewResult(valid, input), valid);
  assert.deepEqual(validateLocalPreviewResult(valid, input, 2), valid);
  assert.throws(() => validateLocalPreviewResult(valid, input, 1), LocalPreviewError);
  const observed = { ...valid, sourcePrevalidation: { state: "observed", sourceFields: ["id"], missingSource: ["missing"], nullableTargets: ["Target"] } };
  assert.deepEqual(validateLocalPreviewResult(observed, input), observed);
  const coverage = { parentsObserved: 12, parentsQueried: 2, childRequests: 1, childrenObserved: 3, partial: true };
  assert.deepEqual(validateLocalPreviewResult({ ...valid, truncated: true, coverage }, input).coverage, coverage);
  assert.throws(() => validateLocalPreviewResult({ ...valid, coverage }, input), LocalPreviewError);
  assert.throws(() => validateLocalPreviewResult({ ...valid, truncated: true, coverage: { ...coverage, parentsQueried: 6 } }, input), LocalPreviewError);
  assert.throws(() => validateLocalPreviewResult({ ...valid, truncated: true, coverage, mode: "probe" }, { ...input, mode: "probe" }), LocalPreviewError);
  assert.throws(() => validateLocalPreviewResult({ ...valid, sourcePrevalidation: { ...observed.sourcePrevalidation, token: "secret" } }, input), LocalPreviewError);
  for (const bad of [
    { ...valid, columns: [null] },
    { ...valid, columns: [{ name: "id", dtype: "int64" }, { name: "id", dtype: "object" }] },
    { ...valid, rows: [null] },
    { ...valid, rows: [{ id: { secret: "x" } }] },
    { ...valid, rowCount: 2 },
    { ...valid, requestsUsed: -1 },
    { ...valid, requestsUsed: 0 },
    { ...valid, requestsUsed: 26 },
    { ...valid, requestsUsed: 1.5 },
    { ...valid, requestsUsed: undefined },
    { ...valid, timingsMs: { total: Infinity } },
    { ...valid, rows: [{ extra: 1 }] },
  ]) assert.throws(() => validateLocalPreviewResult(bad, input), LocalPreviewError);
});

test("somente uma prévia por cliente pode estar ativa", () => {
  const release = acquireLocalPreview("CLIENTE");
  try {
    assert.throws(() => acquireLocalPreview("CLIENTE"), (error) => error instanceof LocalPreviewError && error.status === 409);
    const other = acquireLocalPreview("OUTRO");
    other();
  } finally { release(); }
  const again = acquireLocalPreview("CLIENTE");
  again();
});

test("stdout JSON do Python preserva nome acentuado quando o pipe usa UTF-8", (t) => {
  const python = process.platform === "win32" ? "D:\\DATAMAT\\_PY\\.venv\\Scripts\\python.exe" : "/usr/bin/python3";
  if (!existsSync(python)) return t.skip("Python de teste indisponível");
  const jobName = "Carga STG Bling Módulos Situações";
  const script = "import json;print(json.dumps({'status':'ok','mode':'preview','jobName':'Carga STG Bling M\\u00f3dulos Situa\\u00e7\\u00f5es','sourceType':'api','columns':[],'rows':[],'rowCount':0,'truncated':False,'requestsUsed':1,'timingsMs':{'total':0}},ensure_ascii=False))";
  const raw = execFileSync(python, ["-c", script], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  const result = validateLocalPreviewResult(JSON.parse(raw), { tenantId: "LOJAJUNTOS", jobName, mode: "preview", rows: 1 });
  assert.equal(result.jobName, jobName);
});
