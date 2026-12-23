import assert from "node:assert/strict";
import test from "node:test";
import { normalizeDraftPreviewInput } from "../src/lib/pipelines/local-draft-preview.ts";

const env = { PIPELINE_PREVIEW_ALLOWED_HOSTS: "api.example.com,other.example.com" };
const base = { tenantId: "TEST", mode: "preview", rows: 5, config: {
  jobName: "API Teste", baseUrl: "https://api.example.com/v3", endpointPath: "items",
  authKind: "none", fields: [{ source: "id", target: "Id" }], keyCols: ["Id"],
} };

test("aceita configuração efêmera sem credenciais para host HTTPS allowlisted", () => {
  assert.deepEqual(normalizeDraftPreviewInput(base, env), base);
  assert.equal(normalizeDraftPreviewInput({ ...base, mode: "probe", config: { ...base.config, fields: [], keyCols: [] } }, env).mode, "probe");
  assert.deepEqual(normalizeDraftPreviewInput({ ...base, config: { ...base.config, params: { name: "Alice", email: "alice@example.com" } } }, env).config.params,
    { name: "Alice", email: "alice@example.com" });
});

test("bloqueia destinos internos, outro host, caminhos e headers arbitrários", () => {
  for (const item of [
    { ...base.config, baseUrl: "http://api.example.com/v3" },
    { ...base.config, baseUrl: "https://127.0.0.1/v3" },
    { ...base.config, baseUrl: "https://other-private.example.com/v3" },
    { ...base.config, baseUrl: "https://api.example.com/%2e%2e/admin" },
    { ...base.config, endpointPath: "../admin" },
    { ...base.config, headers: { Authorization: "Bearer secret" } },
    { ...base.config, params: { api_key: "secret" } },
    { ...base.config, params: { status: "Bearer secret" } },
  ]) assert.throws(() => normalizeDraftPreviewInput({ ...base, config: item }, env));
});

test("rejeita mapping incompleto, repetido e origem sem configuração", () => {
  for (const config of [
    { ...base.config, fields: [] },
    { ...base.config, fields: [{ source: "id", target: "Id" }, { source: "other", target: "Id" }] },
    { ...base.config, keyCols: ["Missing"] },
    { ...base.config, fields: [{ source: "id", target: "Id", code: "x" }] },
  ]) assert.throws(() => normalizeDraftPreviewInput({ ...base, config }, env));
});

test("rejeita corpo lógico com opções extras e limite de linhas", () => {
  assert.throws(() => normalizeDraftPreviewInput({ ...base, command: "drop" }, env));
  assert.throws(() => normalizeDraftPreviewInput({ ...base, rows: 21 }, env));
  assert.throws(() => normalizeDraftPreviewInput({ ...base, mode: "job_stg" }, env));
});
