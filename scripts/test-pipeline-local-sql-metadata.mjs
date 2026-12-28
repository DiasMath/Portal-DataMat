import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalSqlMetadataError, localSqlMetadataConfig, parseSqlSourceDraft, readLocalSqlMetadata, validateLocalSqlMetadata } from "../src/lib/pipelines/local-sql-metadata.ts";

const draft = { tenantId: "DEMO", kind: "source", name: "Pedidos SQL",
  config: { type: "database", connectionRef: "OLTP_RO", objectRef: "oltp.pedidos" } };
const valid = { schemaVersion: 1, tenantId: "DEMO", sourceName: "Pedidos SQL", connectionRef: "OLTP_RO",
  sourceType: "database", evidence: "sql_table_metadata", capturedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"), complete: false,
  table: { schema: "oltp", name: "pedidos" }, columns: [{ name: "id", type: "bigint", nullable: false, ordinal: 1 }] };

test("fonte SQL exige tabela declarada, sem query", () => {
  assert.deepEqual(parseSqlSourceDraft(draft), draft);
  for (const source of [
    { ...draft, config: { ...draft.config, queryRef: "Consulta" } },
    { ...draft, config: { ...draft.config, objectRef: "oltp.pedidos;DROP" } },
    { ...draft, config: { ...draft.config, objectRef: "pedidos" } },
  ]) assert.throws(() => parseSqlSourceDraft(source), Error);
});

test("metadados de colunas correspondem à fonte e rejeitam valores/segredos", () => {
  const result = validateLocalSqlMetadata(valid, parseSqlSourceDraft(draft));
  assert.deepEqual(result.observation.fields, ["id"]);
  assert.equal(result.observation.complete, false);
  for (const changed of [
    { ...valid, connectionRef: "OUTRA" },
    { ...valid, table: { schema: "oltp", name: "outros" } },
    { ...valid, rows: [{ id: 1 }] },
    { ...valid, columns: [{ name: "id", type: "bigint", nullable: false, ordinal: 1, value: "secret" }] },
  ]) assert.throws(() => validateLocalSqlMetadata(changed, parseSqlSourceDraft(draft)), LocalSqlMetadataError);
});

test("configuração fica desligada sem opt-in e credenciais próprias", () => {
  assert.equal(localSqlMetadataConfig({ NODE_ENV: "development", PIPELINE_SQL_SOURCE_METADATA_ENABLED: "no" }), null);
  assert.equal(localSqlMetadataConfig({ NODE_ENV: "production", PIPELINE_SQL_SOURCE_METADATA_ENABLED: "yes" }), null);
  assert.equal(localSqlMetadataConfig({ NODE_ENV: "development", PIPELINE_SQL_SOURCE_METADATA_ENABLED: "yes" }), null);
});

test("worker que encerra antes de ler stdin retorna erro controlado", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pipeline-sql-worker-"));
  try {
    const worker = join(dir, "exit-early.cjs");
    writeFileSync(worker, "process.exit(7);\n", "utf8");
    await assert.rejects(
      readLocalSqlMetadata(draft, { python: process.execPath, worker, env: process.env }),
      (error) => error instanceof LocalSqlMetadataError && [502, 503].includes(error.status),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
