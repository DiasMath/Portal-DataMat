import assert from "node:assert/strict";
import test from "node:test";
import { forgetSheetsObservation, recentSheetsObservations, rememberSheetsObservation } from "../src/lib/pipelines/source-observation-memory.ts";
import { validateConfigDrafts } from "../src/lib/pipelines/config-validation.ts";

const tenantId = "DEMO_ISOLADA";
const sourceName = "Fonte Carga STG File Metas Vendedor";
const now = Date.parse("2030-01-02T12:00:00.000Z");
const config = { root: "C:\\fixture", python: "python", worker: "worker", sourceNames: [sourceName], allowlist: "allowlist-v1" };
const source = { id: "source-1", tenantId, kind: "source", name: sourceName, revision: 1,
  createdAt: "2030-01-01T00:00:00Z", updatedAt: "2030-01-01T00:00:00Z",
  config: { type: "google_sheets", connectionRef: "Service Account", objectRef: "Metas", sheetRangeRef: "Faixa 1" } };
const mapping = { ...source, id: "mapping-1", kind: "mapping", name: "Mapa Metas", config: { fields: [{ source: "Data", target: "Data" }, { source: "Meta", target: "Valor" }] } };
const job = { ...source, id: "job-1", kind: "job", name: "Metas", config: { mode: "full", sourceRef: sourceName, mappingRef: mapping.name, stgTable: "stg_meta" } };
const observation = (fields) => ({ schemaVersion: 1, tenantId, sourceName, sourceType: "google_sheets",
  evidence: "sheets_header", capturedAt: "2030-01-02T12:00:00.000Z", fields, complete: false });
const project = (drafts, observations) => validateConfigDrafts(tenantId, drafts, [], null, null, now, observations)
  .items.find((item) => item.id === "job-1").prevalidation;

test("ausência, leitura e atualização do cabeçalho aparecem no job apenas como observação", () => {
  forgetSheetsObservation(tenantId, sourceName);
  assert.equal(project([source, mapping, job], recentSheetsObservations(tenantId, config, [source], now)).source, "unverified");
  rememberSheetsObservation({ ...observation(["Data", "Meta"]), mappingState: "observed", missingSource: [] }, config, source, now);
  let observations = recentSheetsObservations(tenantId, config, [source], now);
  assert.deepEqual(Object.keys(observations[0]).sort(), ["capturedAt", "complete", "evidence", "fields", "schemaVersion", "sourceName", "sourceType", "tenantId"]);
  assert.equal(project([source, mapping, job], observations).source, "observed");
  assert.deepEqual(project([source, mapping, job], observations).missingSource, []);
  rememberSheetsObservation(observation(["Data"]), config, source, now + 1);
  observations = recentSheetsObservations(tenantId, config, [source], now + 1);
  assert.deepEqual(project([source, mapping, job], observations).missingSource, ["Meta"]);
  assert.equal(project([source, mapping, job], observations).issues[0].code, "source_field_unobserved");
  forgetSheetsObservation(tenantId, sourceName);
});

test("tenant, allowlist, revisão, config, nome e tipo incompatíveis descartam a evidência", () => {
  rememberSheetsObservation(observation(["Data"]), config, source, now);
  assert.deepEqual(recentSheetsObservations("OUTRO", config, [source], now), []);
  assert.deepEqual(recentSheetsObservations(tenantId, config, [{ ...source, revision: 2 }], now), []);
  rememberSheetsObservation(observation(["Data"]), config, source, now);
  assert.deepEqual(recentSheetsObservations(tenantId, config, [{ ...source, config: { ...source.config, sheetRangeRef: "Outra" } }], now), []);
  rememberSheetsObservation(observation(["Data"]), config, source, now);
  assert.deepEqual(recentSheetsObservations(tenantId, { ...config, allowlist: "allowlist-v2" }, [source], now), []);
  rememberSheetsObservation(observation(["Data"]), config, source, now);
  assert.deepEqual(recentSheetsObservations(tenantId, config, [{ ...source, name: "Outra fonte" }], now), []);
  rememberSheetsObservation(observation(["Data"]), config, source, now);
  assert.deepEqual(recentSheetsObservations(tenantId, config, [{ ...source, config: { ...source.config, type: "file" } }], now), []);
  assert.equal(project([{ ...source, config: { ...source.config, type: "file" } }, mapping, job], [observation(["Data"])]).source, "unverified");
});

test("TTL e observação de outro tenant não contaminam a validação", () => {
  rememberSheetsObservation(observation(["Data"]), config, source, now);
  assert.deepEqual(recentSheetsObservations(tenantId, config, [source], now + 15 * 60_000), []);
  assert.equal(project([source, mapping, job], [{ ...observation(["Data"]), tenantId: "OUTRO" }]).source, "unverified");
});
