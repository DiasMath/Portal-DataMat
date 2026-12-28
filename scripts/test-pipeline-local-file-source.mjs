import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localFileConfig, selectLocalFile, validateLocalFileResult } from "../src/lib/pipelines/local-file-source.ts";

const draft = { tenantId: "TEST", kind: "source", name: "Metas CSV", config: {
  type: "file", connectionRef: "Arquivo local", objectRef: "Metas", fileRef: "metas",
} };
const entry = { tenantId: "TEST", sourceName: "Metas CSV", connectionRef: "Arquivo local", objectRef: "Metas", fileRef: "metas", relativePath: "tenant/metas.csv", delimiter: ";" };

test("allowlist fecha tenant, nome, alias e caminho vindo somente do servidor", () => {
  const root = mkdtempSync(join(tmpdir(), "pipeline-header-"));
  try {
    const env = { NODE_ENV: "development", PIPELINE_LOCAL_FILE_HEADER_ENABLED: "yes", PIPELINE_LOCAL_FILE_ROOT: root,
      PIPELINE_LOCAL_FILE_PYTHON: process.execPath, PIPELINE_LOCAL_FILE_SOURCES: JSON.stringify([entry]) };
    const config = localFileConfig("TEST", env);
    assert.ok(config);
    assert.equal(selectLocalFile(draft, config).entry.relativePath, "tenant/metas.csv");
    for (const changed of [
      { ...draft, tenantId: "OTHER" }, { ...draft, name: "Other" },
      { ...draft, config: { ...draft.config, fileRef: "other" } },
      { ...draft, config: { ...draft.config, connectionRef: "Outra conexão" } },
      { ...draft, config: { ...draft.config, objectRef: "Outro objeto" } },
      { ...draft, config: { ...draft.config, path: "C:/secret.csv" } },
    ]) assert.throws(() => selectLocalFile(changed, config));
    assert.equal(localFileConfig("TEST", { ...env, NODE_ENV: "production" }), null);
    assert.equal(localFileConfig("TEST", { ...env, PIPELINE_LOCAL_FILE_SOURCES: JSON.stringify([{ ...entry, relativePath: "../secret.csv" }]) }), null);
    assert.equal(localFileConfig("TEST", { ...env, PIPELINE_LOCAL_FILE_SOURCES: JSON.stringify([{ ...entry, relativePath: "/secret.csv" }]) }), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("resposta aceita só nomes de colunas, sem caminho, linhas ou segredo", () => {
  const now = Date.parse("2030-01-02T12:00:00Z");
  const observation = { schemaVersion: 1, tenantId: "TEST", sourceName: "Metas Mês", sourceType: "file",
    evidence: "file_header", capturedAt: "2030-01-02T12:00:00Z", fields: ["id", "Data Emissão"], complete: false };
  assert.deepEqual(validateLocalFileResult({ status: "ok", observation }, "TEST", "Metas Mês", now), observation);
  for (const value of [
    { ...observation, path: "C:/secret.csv" }, { ...observation, rows: [{ id: 1 }] },
    { ...observation, tenantId: "OTHER" }, { ...observation, complete: true },
  ]) assert.throws(() => validateLocalFileResult({ status: "ok", observation: value }, "TEST", "Metas Mês", now));
});
