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

test("pré-validação de origem e STG distingue amostra de metadados completos", () => {
  const now = Date.parse("2030-01-02T12:00:00.000Z");
  const capturedAt = "2030-01-02T11:00:00.000Z";
  const schema = { schemaVersion: 1, source: "mysql_information_schema_readonly", tenantId, capturedAt,
    tables: [{ schema: "stg_demo", name: "stg_pedidos", columns: [{ name: "pedido_id", type: "bigint", nullable: false, ordinal: 1 }] }] };
  const sample = { schemaVersion: 1, tenantId, sourceName: "Pedidos API", sourceType: "api", evidence: "api_sample", capturedAt, fields: [], complete: false };
  const sampleResult = validateConfigDrafts(tenantId, [source, mapping, job], [], inventory, schema, now, [sample]);
  const samplePreflight = sampleResult.items.find((item) => item.id === "j1").prevalidation;
  assert.equal(samplePreflight.state, "observed");
  assert.deepEqual(samplePreflight.issues, [{ code: "source_field_unobserved", severity: "warning" }]);
  const complete = { ...sample, evidence: "openapi_schema", fields: ["id"], complete: true };
  const completeResult = validateConfigDrafts(tenantId, [source, mapping, job], [], inventory, schema, now, [complete]);
  assert.equal(completeResult.items.find((item) => item.id === "j1").prevalidation.state, "confirmed");
  const completeMissing = validateConfigDrafts(tenantId, [source, mapping, job], [], inventory, schema, now,
    [{ ...complete, fields: ["outro_campo"] }]);
  assert.equal(completeMissing.items.find((item) => item.id === "j1").status, "invalid_draft");
  assert.deepEqual(completeMissing.items.find((item) => item.id === "j1").prevalidation.issues,
    [{ code: "source_field_missing", severity: "error" }]);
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

test("mapping aponta chaves, comparação, data e regras para colunas produzidas", () => {
  const valid = { ...mapping, config: {
    fields: [{ source: "id", target: "Pedido_ID" }, { source: "data", target: "Data" }],
    keyCols: ["pedido_id", "ItemLinha"], compareCols: ["data"], dateCol: "Data",
    lineNumberColumn: "ItemLinha", lineNumberParentCol: "Pedido_ID",
    validationRules: [{ field: "Pedido_ID", nullable: false }],
  } };
  const validItem = validateConfigDrafts(tenantId, [valid], [], null).items[0];
  assert.equal(validItem.status, "valid_draft");
  assert.deepEqual(validItem.issues, []);

  const broken = { ...valid, config: { ...valid.config,
    keyCols: ["NaoExiste"], compareCols: ["NaoCompara"], dateCol: "DataErrada",
    lineNumberParentCol: "PaiErrado", validationRules: [{ field: "NaoValida", nullable: false }],
  } };
  const item = validateConfigDrafts(tenantId, [broken], [], null).items[0];
  assert.equal(item.status, "invalid_draft");
  assert.deepEqual(item.issues.map((entry) => entry.code), [
    "mapping_key_missing", "mapping_compare_missing", "mapping_date_missing", "mapping_rule_missing", "mapping_parent_missing",
  ]);
  assert.equal(item.databaseVerified, false);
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

test("tabela STG observada informa só a existência recente e não valida a carga", () => {
  const capturedAt = "2030-01-02T11:00:00.000Z";
  const now = Date.parse("2030-01-02T12:00:00.000Z");
  const table = { schema: "stg_demo", name: "stg_pedidos", columns: [{ name: "pedido_id", type: "bigint", nullable: false, ordinal: 1 }] };
  const schema = { schemaVersion: 1, source: "mysql_information_schema_readonly", tenantId, capturedAt, tables: [table] };
  const current = validateConfigDrafts(tenantId, [source, mapping, job], [], inventory, schema, now);
  assert.deepEqual(current.items.find((item) => item.id === "j1").stgTableObserved, { schema: "stg_demo", name: "stg_pedidos", capturedAt });
  assert.deepEqual(current.items.find((item) => item.id === "m1").stgColumnsObserved, { schema: "stg_demo", table: "stg_pedidos", capturedAt, matched: 1, missing: 0, total: 1, missingTargets: [] });
  assert.equal(current.items.find((item) => item.id === "m1").databaseVerified, false);
  assert.equal(current.items.find((item) => item.id === "j1").status, "unverified_database");
  assert.equal(current.items.find((item) => item.id === "j1").databaseVerified, false);
  const old = validateConfigDrafts(tenantId, [job], [], inventory, schema, now + 25 * 60 * 60 * 1000);
  assert.equal(old.items[0].stgTableObserved, undefined);
  const other = validateConfigDrafts(tenantId, [job], [], inventory, { ...schema, tenantId: "OUTRO" }, now);
  assert.equal(other.items[0].stgTableObserved, undefined);
  const ambiguous = validateConfigDrafts(tenantId, [job], [], inventory, { ...schema, tables: [table, { ...table, schema: "stg_outra" }] }, now);
  assert.equal(ambiguous.items[0].stgTableObserved, undefined);
  const differentCase = validateConfigDrafts(tenantId, [{ ...job, config: { ...job.config, stgTable: "STG_PEDIDOS" } }], [], inventory, schema, now);
  assert.equal(differentCase.items[0].stgTableObserved, undefined);
});

test("mapping e job ficam inválidos por destino ausente apenas com STG inequívoca e recente", () => {
  const capturedAt = "2030-01-02T11:00:00.000Z";
  const now = Date.parse("2030-01-02T12:00:00.000Z");
  const table = { schema: "stg_demo", name: "stg_pedidos", columns: [{ name: "pedido_id", type: "bigint", nullable: false, ordinal: 1 }] };
  const schema = { schemaVersion: 1, source: "mysql_information_schema_readonly", tenantId, capturedAt, tables: [table] };
  const changed = { ...mapping, config: { fields: [{ source: "id", target: "id_inexistente" }] } };
  const current = validateConfigDrafts(tenantId, [source, changed, job], [], null, schema, now).items.find((item) => item.id === "m1");
  assert.deepEqual(current.stgColumnsObserved, { schema: "stg_demo", table: "stg_pedidos", capturedAt, matched: 0, missing: 1, total: 1, missingTargets: ["id_inexistente"] });
  assert.deepEqual(current.issues.map((entry) => entry.code), ["mapping_targets_not_in_stg"]);
  assert.equal(current.status, "invalid_draft");
  assert.equal(current.databaseVerified, false);
  const invalidJob = validateConfigDrafts(tenantId, [source, changed, job], [], null, schema, now).items.find((item) => item.id === "j1");
  assert.equal(invalidJob.status, "invalid_draft");
  assert.deepEqual(invalidJob.prevalidation.issues, [
    { code: "source_unavailable", severity: "info" },
    { code: "stg_target_missing", severity: "error" },
  ]);
  const stale = validateConfigDrafts(tenantId, [source, changed, job], [], null, schema, now + 25 * 60 * 60 * 1000).items.find((item) => item.id === "m1");
  assert.equal(stale.stgColumnsObserved, undefined);
  assert.deepEqual(stale.issues, []);
  const ambiguous = validateConfigDrafts(tenantId, [source, changed, job], [], null, { ...schema, tables: [table, { ...table, schema: "stg_outro" }] }, now).items.find((item) => item.id === "m1");
  assert.equal(ambiguous.stgColumnsObserved, undefined);
  assert.deepEqual(ambiguous.issues, []);
  const foreign = validateConfigDrafts(tenantId, [source, changed, job], [], null, { ...schema, tenantId: "OUTRO" }, now).items.find((item) => item.id === "m1");
  assert.equal(foreign.stgColumnsObserved, undefined);
  const secondJob = { ...job, id: "j2", name: "Pedidos 2" };
  const shared = validateConfigDrafts(tenantId, [source, changed, job, secondJob], [], null, schema, now).items.find((item) => item.id === "m1");
  assert.equal(shared.stgColumnsObserved, undefined);
});
