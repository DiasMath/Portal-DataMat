import assert from "node:assert/strict";
import test from "node:test";
import { InventoryError, inventoryAllowedTenants, inventoryAuthorized, inventoryDigest, inventoryKey, inventoryStatus, normalizeInventory } from "../src/lib/pipelines/inventory.ts";

function sample() {
  return { schemaVersion: 1, source: "local_inventory_readonly", tenantId: "LOJAJUNTOS", capturedAt: new Date().toISOString(),
    jobs: [{ id: "job-abc123", name: "Pedidos Loja", source: "API", stgTable: "stg_pedidos", mappingName: "PedidosMap" }],
    mappings: [{ id: "mapping-abc123", name: "PedidosMap", fieldCount: 2, sourceFields: [], targetFields: ["pedido_id", "valor"] }] };
}

test("normaliza somente inventário sanitizado e preserva nomes de campos", () => {
  const input = sample();
  const value = normalizeInventory(input);
  assert.equal(value.jobs[0].stgTable, "stg_pedidos");
  assert.deepEqual(value.mappings[0].targetFields, ["pedido_id", "valor"]);
  assert.equal(inventoryDigest(value), inventoryDigest(normalizeInventory(input)));
  assert.equal(inventoryStatus(value.capturedAt), "available");
  assert.equal(inventoryStatus(new Date(Date.now() - 25 * 3600_000).toISOString()), "stale");
  assert.equal(inventoryStatus(null), "unavailable");
});

test("rejeita segredos, paths, corpo extra, duplicatas e contagem inventada", () => {
  const path = sample(); path.jobs[0].stgTable = "D:\\DATAMAT\\_PY";
  assert.throws(() => normalizeInventory(path), InventoryError);
  const url = sample(); url.jobs[0].source = "https://api.example.com";
  assert.throws(() => normalizeInventory(url), InventoryError);
  const secretJob = sample(); secretJob.jobs[0].name = "api_key";
  assert.throws(() => normalizeInventory(secretJob), InventoryError);
  const secretField = sample(); secretField.mappings[0].targetFields = ["password"];
  assert.throws(() => normalizeInventory(secretField), InventoryError);
  const extra = { ...sample(), rawCode: "secret" };
  assert.throws(() => normalizeInventory(extra), InventoryError);
  const duplicate = sample(); duplicate.jobs.push({ ...duplicate.jobs[0] });
  assert.throws(() => normalizeInventory(duplicate), /duplicados/);
  const count = sample(); count.mappings[0].fieldCount = 1;
  assert.throws(() => normalizeInventory(count), /Contagem/);
});

test("chave e allowlist são dedicadas por tenant", () => {
  const keys = JSON.stringify({ LOJAJUNTOS: "x".repeat(32), OTHER: "y".repeat(32) });
  assert.equal(inventoryKey("LOJAJUNTOS", keys), "x".repeat(32));
  assert.equal(inventoryKey("UNKNOWN", keys), null);
  const duplicated = JSON.stringify({ LOJAJUNTOS: "x".repeat(32), OTHER: "x".repeat(32) });
  assert.equal(inventoryKey("LOJAJUNTOS", duplicated), null);
  assert.equal(inventoryKey("OTHER", duplicated), null);
  assert.equal(inventoryAuthorized(`Bearer ${"x".repeat(32)}`, "x".repeat(32)), true);
  assert.equal(inventoryAuthorized(`Bearer ${"y".repeat(32)}`, "x".repeat(32)), false);
  assert.deepEqual([...inventoryAllowedTenants("LOJAJUNTOS,OTHER")], ["LOJAJUNTOS", "OTHER"]);
});
