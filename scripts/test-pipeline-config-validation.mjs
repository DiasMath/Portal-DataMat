import assert from "node:assert/strict";
import test from "node:test";
import { validateConfigDrafts } from "../src/lib/pipelines/config-validation.ts";

const tenantId = "DEMO_ISOLADA";
const draft = (id, kind, name, config) => ({ id, kind, name, config, tenantId, revision: 1, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" });
const source = draft("s1", "source", "Pedidos API", { type: "api", connectionRef: "Conexao Demo", objectRef: "Pedidos" });
const mapping = draft("m1", "mapping", "Mapa Pedidos", { fields: [{ source: "id", target: "pedido_id" }] });
const job = draft("j1", "job", "Pedidos", { mode: "full", sourceRef: "Pedidos API", mappingRef: "Mapa Pedidos", stgTable: "stg_pedidos" });
const inventory = { tenantId, jobs: [{ id: "catalog-job", name: "Pedidos", stgTable: "stg_pedidos" }], mappings: [{ id: "catalog-map", name: "Mapa Pedidos", targetFields: ["pedido_id"] }] };

test("refs válidas ainda ficam não verificadas no banco; nenhum publicável", () => {
  const result = validateConfigDrafts(tenantId, [source, mapping, job], [{ id: "flow-1", tenantId, name: "Flow Demo", nodes: [], edges: [] }], inventory);
  assert.equal(result.summary.missingReference, 0);
  assert.equal(result.items.find((item) => item.id === "j1").status, "unverified_database");
  assert.equal(result.items.find((item) => item.id === "m1").status, "valid_draft");
  assert.ok(result.items.every((item) => item.databaseVerified === false));
  assert.equal(JSON.stringify(result).includes("publicable"), false);
});

test("refs órfãs, duplicatas NFKC/casefold e grafo inválido são apontados", () => {
  const badJob = { ...job, config: { ...job.config, sourceRef: "Inexistente", mappingRef: "Inexistente" } };
  const duplicate = { ...source, id: "s2", name: "PEDIDOS API" };
  const invalidFlow = { id: "f2", tenantId, name: "Flow Quebrado", nodes: [], edges: [{ id: "edge", source: "x", target: "y" }] };
  const result = validateConfigDrafts(tenantId, [source, duplicate, mapping, badJob], [invalidFlow], null);
  assert.equal(result.items.find((item) => item.id === "j1").status, "missing_reference");
  assert.deepEqual(result.items.find((item) => item.id === "j1").issues.map((item) => item.code), ["source_ref_missing", "mapping_ref_missing"]);
  assert.equal(result.items.find((item) => item.id === "s1").status, "invalid_draft");
  assert.equal(result.items.find((item) => item.id === "f2").status, "invalid_draft");
});

test("inventário alheio é ignorado e divergências viram aviso, não confirmação de banco", () => {
  const mismatch = { ...inventory, jobs: [{ ...inventory.jobs[0], stgTable: "stg_outro" }], mappings: [{ ...inventory.mappings[0], targetFields: ["id_outro"] }] };
  const result = validateConfigDrafts(tenantId, [source, mapping, job], [], mismatch);
  assert.ok(result.items.find((item) => item.id === "j1").issues.some((item) => item.code === "table_mismatch"));
  assert.ok(result.items.find((item) => item.id === "m1").issues.some((item) => item.code === "mapping_fields_mismatch"));
  assert.equal(result.items.find((item) => item.id === "j1").status, "unverified_database");
  const foreign = validateConfigDrafts(tenantId, [source, mapping, job], [], { ...mismatch, tenantId: "OUTRO" });
  assert.deepEqual(foreign.items.find((item) => item.id === "j1").issues, []);
});
