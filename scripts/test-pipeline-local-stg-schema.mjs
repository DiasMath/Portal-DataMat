import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  LocalStgSchemaError, allowedStgTables, localStgSchemaConfig, readLocalStgSchema,
  recentLocalStgSchema, storeLocalStgSchema,
} from "../src/lib/pipelines/local-stg-schema.ts";

const now = new Date().toISOString();
const inventory = (tenantId = "TEST1", table = "pedidos") => ({
  schemaVersion: 1, source: "local_inventory_readonly", tenantId, capturedAt: now,
  jobs: [{ id: "job_1", name: "Carga Pedidos", source: "Fonte", stgTable: table, mappingName: "Mapa" }],
  mappings: [{ id: "map_1", name: "Mapa", fieldCount: 1, sourceFields: ["id"], targetFields: ["id"] }],
  digest: "ignored-firestore-field", receivedAt: now,
});
const snapshot = (tenantId = "TEST1", table = "pedidos") => ({
  schemaVersion: 1, source: "mysql_information_schema_readonly", tenantId, capturedAt: now,
  tables: [{ schema: "TEST_STG", name: table, columns: [{ name: "id", type: "bigint", nullable: false, ordinal: 1 }] }],
});

test("configuração STG exige opt-in e mapping explícito do cliente", () => {
  const root = mkdtempSync(join(tmpdir(), "pipeline-stg-config-"));
  try {
    const fakePython = process.platform === "win32" ? join(root, ".venv", "Scripts", "python.exe") : join(root, ".venv", "bin", "python");
    mkdirSync(dirname(fakePython), { recursive: true }); writeFileSync(fakePython, "");
    const env = { NODE_ENV: "development", PIPELINE_LOCAL_STG_SCHEMA_ENABLED: "yes", PIPELINE_LOCAL_STG_SCHEMAS: '{"TEST1":"TEST_STG"}',
      PIPELINE_LOCAL_PREVIEW_ROOT: root, PIPELINE_SQL_SOURCE_RO_HOST: "127.0.0.1", PIPELINE_SQL_SOURCE_RO_USER: "reader", PIPELINE_SQL_SOURCE_RO_PASSWORD: "fake" };
    assert.equal(localStgSchemaConfig("TEST1", { ...env, PIPELINE_LOCAL_STG_SCHEMA_ENABLED: "no" }), null);
    assert.equal(localStgSchemaConfig("TEST1", { ...env, NODE_ENV: "production" }), null);
    assert.equal(localStgSchemaConfig("TEST2", env), null);
    const config = localStgSchemaConfig("TEST1", env);
    assert.equal(config?.schema, "TEST_STG");
    assert.equal(config?.env.PIPELINE_RO_MYSQL_PASSWORD, "fake");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("allowlist vem só do inventário do mesmo tenant; cache vinculado ao digest e expira", () => {
  const config = { tenantId: "TEST1", schema: "TEST_STG", identity: "config-a" };
  const first = allowedStgTables(inventory(), config);
  assert.deepEqual(first.names, ["pedidos"]);
  assert.throws(() => allowedStgTables(inventory("TEST2"), config), LocalStgSchemaError);
  assert.throws(() => allowedStgTables(inventory("TEST1", "outro.tabela"), config), LocalStgSchemaError);
  assert.notEqual(first.identity, allowedStgTables(inventory("TEST1", "clientes"), config).identity);
  storeLocalStgSchema("TEST1", first.identity, snapshot(), 1_000);
  assert.equal(recentLocalStgSchema("TEST1", first.identity, 2_000)?.tables[0].name, "pedidos");
  assert.equal(recentLocalStgSchema("TEST2", first.identity, 2_000), null);
  assert.equal(recentLocalStgSchema("TEST1", "other-digest", 2_000), null);
  storeLocalStgSchema("TEST1", first.identity, snapshot(), 1_000);
  assert.equal(recentLocalStgSchema("TEST1", first.identity, 1_000 + 15 * 60_000), null);
});

test("worker falso aceita somente tabelas e colunas esperadas, sem linhas", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pipeline-stg-worker-"));
  try {
    const worker = join(dir, "worker.cjs");
    const config = { tenantId: "TEST1", schema: "TEST_STG", python: process.execPath, worker, env: process.env, identity: "test" };
    writeFileSync(worker, `process.stdout.write(${JSON.stringify(JSON.stringify(snapshot()))});`);
    const result = await readLocalStgSchema(config, ["pedidos"]);
    assert.equal(result.tables[0].columns[0].name, "id");
    writeFileSync(worker, `process.stdout.write(${JSON.stringify(JSON.stringify(snapshot("TEST2")))});`);
    await assert.rejects(readLocalStgSchema(config, ["pedidos"]), LocalStgSchemaError);
    writeFileSync(worker, `process.stdout.write(${JSON.stringify(JSON.stringify(snapshot()))});`);
    await assert.rejects(readLocalStgSchema(config, ["outro"]), LocalStgSchemaError);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
