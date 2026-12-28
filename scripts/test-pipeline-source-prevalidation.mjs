import assert from "node:assert/strict";
import test from "node:test";
import { apiSampleFields, headerFields, metadataColumnFields, normalizeSourceObservation,
  openApiPropertyFields, projectPrevalidation } from "../src/lib/pipelines/source-prevalidation.ts";

const capturedAt = "2026-12-20T10:00:00Z";
const mapping = [{ source: "id", target: "Id" }, { source: "missing", target: "Target" }];
const stg = { schema: "stg", name: "Items", columns: [
  { name: "Id", type: "int", nullable: false, ordinal: 1 },
  { name: "Target", type: "varchar", nullable: true, ordinal: 2 },
] };
const source = (evidence, fields, complete = false) => normalizeSourceObservation({
  schemaVersion: 1, tenantId: "TEST", sourceName: "Items", sourceType: "api", evidence, capturedAt, fields, complete,
});

test("amostra API só observa nomes, sem valores e sem declarar completude", () => {
  assert.deepEqual(apiSampleFields([{ id: 1, person: { email: "a@example.com" } }]), ["id", "person", "person.email"]);
  assert.throws(() => source("api_sample", ["id"], true));
  assert.throws(() => normalizeSourceObservation({ ...source("api_sample", ["id"]), token: "secret" }));
});

test("nome da fonte aceita alias com espaço sem aceitar identificador longo", () => {
  assert.equal(normalizeSourceObservation({ ...source("api_sample", ["id"]), sourceName: "Pedidos SQL" }).sourceName, "Pedidos SQL");
  assert.throws(() => normalizeSourceObservation({ ...source("api_sample", ["id"]), sourceName: "https://example.com/data" }));
  assert.throws(() => normalizeSourceObservation({ ...source("api_sample", ["id"]), sourceName: "a".repeat(48) }));
});

test("cabeçalhos observados aceitam nomes reais com espaço e acento", () => {
  assert.deepEqual(headerFields(["Data Emissão", "Valor Líquido"]), ["Data Emissão", "Valor Líquido"]);
  assert.deepEqual(apiSampleFields([{ "Data Emissão": "2026-01-01" }]), ["Data Emissão"]);
  assert.deepEqual(normalizeSourceObservation({ ...source("api_sample", ["id"]), fields: ["Data Emissão"] }).fields, ["Data Emissão"]);
  assert.throws(() => headerFields(["https://example.com"]));
});

test("OpenAPI inline e metadados SQL/cabeçalhos dão somente nomes", () => {
  assert.deepEqual(openApiPropertyFields({ type: "array", items: { properties: { id: { type: "integer" }, name: { type: "string" } }, additionalProperties: false } }),
    { fields: ["id", "name"], complete: true });
  assert.deepEqual(openApiPropertyFields({ properties: { id: { type: "integer" } } }), { fields: ["id"], complete: false });
  assert.deepEqual(openApiPropertyFields({ $ref: "#/components/schemas/Item" }), { fields: [], complete: false });
  assert.deepEqual(metadataColumnFields([{ name: "id", type: "int" }]), ["id"]);
  assert.deepEqual(headerFields(["id", "name"]), ["id", "name"]);
  assert.throws(() => normalizeSourceObservation({ schemaVersion: 1, tenantId: "TEST", sourceName: "Items", sourceType: "database",
    evidence: "sql_table_metadata", capturedAt, fields: ["id"], complete: true }));
});

test("campo ausente em amostra é aviso, não bloqueio automático", () => {
  const result = projectPrevalidation(mapping, source("api_sample", ["id"]), stg);
  assert.equal(result.state, "observed");
  assert.deepEqual(result.missingSource, ["missing"]);
  assert.deepEqual(result.issues, [{ code: "source_field_unobserved", severity: "warning" }]);
});

test("schema completo e STG confirmam; ausência declarada vira erro", () => {
  assert.equal(projectPrevalidation(mapping, source("openapi_schema", ["id", "missing"], true), stg).state, "confirmed");
  const result = projectPrevalidation(mapping, source("openapi_schema", ["id"], true), stg);
  assert.equal(result.state, "observed");
  assert.deepEqual(result.issues, [{ code: "source_field_missing", severity: "error" }]);
  assert.equal(projectPrevalidation(mapping, null, null).state, "unverified");
});
