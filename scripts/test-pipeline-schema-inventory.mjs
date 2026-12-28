import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SchemaInventoryError, normalizeSchemaInventory, schemaAgentKey, schemaAllowedTenants,
  schemaAuthorized, schemaDigest, schemaStatus,
} from "../src/lib/pipelines/schema-inventory.ts";

const now = Date.parse("2030-01-02T12:00:00.000Z");
const valid = {
  schemaVersion: 1, source: "mysql_information_schema_readonly", tenantId: "LOJAJUNTOS",
  capturedAt: "2030-01-02T11:59:00.000Z",
  tables: [{ schema: "stg_lojajuntos", name: "pedidos", columns: [
    { name: "id", type: "bigint", nullable: false, ordinal: 1 },
    { name: "valor", type: "decimal", nullable: true, ordinal: 2 },
  ] }],
};
function rejects(value) {
  assert.throws(() => normalizeSchemaInventory(value, now), (error) => error instanceof SchemaInventoryError && error.status === 400);
}

test("normaliza somente metadados de tabela e coluna", () => {
  assert.deepEqual(normalizeSchemaInventory(valid, now), valid);
  assert.equal(schemaStatus(valid.capturedAt, now), "available");
  assert.equal(schemaStatus("2030-01-01T00:00:00.000Z", now), "stale");
  assert.equal(schemaStatus(null, now), "unavailable");
  assert.equal(schemaDigest(valid), schemaDigest(normalizeSchemaInventory(valid, now)));
});

test("não aceita linhas, valores, SQL, credenciais ou tipos com enum de valores", () => {
  rejects({ ...valid, rows: [{ id: 1 }] });
  rejects({ ...valid, password: "secret" });
  rejects({ ...valid, tables: [{ ...valid.tables[0], rows: [{ id: 1 }] }] });
  rejects({ ...valid, tables: [{ ...valid.tables[0], name: "pedidos; DROP TABLE x" }] });
  rejects({ ...valid, tables: [{ ...valid.tables[0], columns: [{ ...valid.tables[0].columns[0], type: "enum('secret')" }] }] });
  rejects({ ...valid, tables: [{ ...valid.tables[0], columns: [{ ...valid.tables[0].columns[0], value: "secret" }] }] });
});

test("recusa tabelas e colunas duplicadas, ordinal inválido e horário fora da janela", () => {
  rejects({ ...valid, tables: [] });
  rejects({ ...valid, tables: [valid.tables[0], { ...valid.tables[0], name: "PEDIDOS" }] });
  rejects({ ...valid, tables: [{ ...valid.tables[0], columns: [valid.tables[0].columns[0], { ...valid.tables[0].columns[0], name: "ID", ordinal: 2 }] }] });
  rejects({ ...valid, tables: [{ ...valid.tables[0], columns: [{ ...valid.tables[0].columns[0], ordinal: 2 }] }] });
  rejects({ ...valid, capturedAt: "2029-11-01T00:00:00.000Z" });
  rejects({ ...valid, capturedAt: "2030-01-02T12:06:00.000Z" });
});

test("chave dedicada exige tenant permitido e comparação segura", () => {
  assert.deepEqual([...schemaAllowedTenants("LOJAJUNTOS,bad/name,DEMO_ISOLADA")], ["LOJAJUNTOS", "DEMO_ISOLADA"]);
  const key = "s".repeat(32);
  assert.equal(schemaAgentKey("LOJAJUNTOS", JSON.stringify({ LOJAJUNTOS: key })), key);
  assert.equal(schemaAgentKey("OTHER", JSON.stringify({ LOJAJUNTOS: key })), null);
  assert.equal(schemaAgentKey("LOJAJUNTOS", JSON.stringify({ LOJAJUNTOS: key, OTHER: key })), null);
  assert.equal(schemaAgentKey("OTHER", JSON.stringify({ LOJAJUNTOS: key, OTHER: key })), null);
  assert.equal(schemaAuthorized(`Bearer ${key}`, key), true);
  assert.equal(schemaAuthorized(`Bearer ${"x".repeat(32)}`, key), false);
});
