import assert from "node:assert/strict";
import test from "node:test";
import { forgetSqlObservation, recentSqlObservations, rememberSqlObservation,
  forgetSheetsObservation, recentSheetsObservations, rememberSheetsObservation,
  runSqlSourceRead, SqlSourceReadBusyError } from "../src/lib/pipelines/source-observation-memory.ts";
import { validateConfigDrafts } from "../src/lib/pipelines/config-validation.ts";

const tenantId = "DEMO_ISOLADA";
const sourceName = "Pedidos SQL";
const now = Date.parse("2030-02-03T12:00:00.000Z");
const config = { python: "python", worker: "worker", env: {
  PIPELINE_SQL_SOURCE_ALLOWLIST: '{"DEMO_ISOLADA":{"Pedidos SQL":"crm.Pedidos"}}',
  PIPELINE_SQL_SOURCE_RO_HOST: "db.example.test", PIPELINE_SQL_SOURCE_RO_PORT: "3306",
  PIPELINE_SQL_SOURCE_RO_USER: "metadata_ro", PIPELINE_SQL_SOURCE_RO_SSL_CA: "ca.pem",
  PIPELINE_SQL_SOURCE_RO_PASSWORD: "fake-password-v1",
} };
const source = { id: "source-sql", tenantId, kind: "source", name: sourceName, revision: 1,
  createdAt: "2030-02-01T00:00:00Z", updatedAt: "2030-02-01T00:00:00Z",
  config: { type: "database", connectionRef: "OLTP leitura", objectRef: "crm.Pedidos" } };
const mapping = { ...source, id: "mapping-sql", kind: "mapping", name: "Mapa Pedidos",
  config: { fields: [{ source: "id", target: "PedidoId" }, { source: "valor", target: "Valor" }] } };
const job = { ...source, id: "job-sql", kind: "job", name: "Pedidos",
  config: { mode: "full", sourceRef: sourceName, mappingRef: mapping.name, stgTable: "stg_pedidos" } };
const observation = (fields) => ({ schemaVersion: 1, tenantId, sourceName, sourceType: "database",
  evidence: "sql_table_metadata", capturedAt: "2030-02-03T12:00:00.000Z", fields, complete: false });
const project = (drafts, observations) => validateConfigDrafts(tenantId, drafts, [], null, null, now, observations)
  .items.find((item) => item.id === "job-sql").prevalidation;

test("metadados SQL explícitos alimentam apenas observação efêmera do mapping", () => {
  forgetSqlObservation(tenantId, sourceName);
  assert.equal(project([source, mapping, job], recentSqlObservations(tenantId, config, [source], now)).source, "unverified");
  rememberSqlObservation(observation(["id", "valor"]), config, source, now);
  let observed = recentSqlObservations(tenantId, config, [source], now);
  assert.deepEqual(observed[0].fields, ["id", "valor"]);
  assert.equal(project([source, mapping, job], observed).source, "observed");
  assert.deepEqual(project([source, mapping, job], observed).missingSource, []);
  rememberSqlObservation(observation(["id"]), config, source, now + 1);
  observed = recentSqlObservations(tenantId, config, [source], now + 1);
  assert.deepEqual(project([source, mapping, job], observed).missingSource, ["valor"]);
  assert.equal(project([source, mapping, job], observed).issues[0].code, "source_field_unobserved");
  forgetSqlObservation(tenantId, sourceName);
});

test("SQL descarta tenant, revisão, configuração, allowlist ou tipo divergente", () => {
  rememberSqlObservation(observation(["id"]), config, source, now);
  assert.deepEqual(recentSqlObservations("OUTRO", config, [source], now), []);
  assert.deepEqual(recentSqlObservations(tenantId, config, [], now), []);
  rememberSqlObservation(observation(["id"]), config, source, now);
  assert.deepEqual(recentSqlObservations(tenantId, config, [{ ...source, revision: 2 }], now), []);
  rememberSqlObservation(observation(["id"]), config, source, now);
  assert.deepEqual(recentSqlObservations(tenantId, config, [{ ...source, config: { ...source.config, objectRef: "crm.Outra" } }], now), []);
  rememberSqlObservation(observation(["id"]), config, source, now);
  assert.deepEqual(recentSqlObservations(tenantId, { ...config, env: { ...config.env, PIPELINE_SQL_SOURCE_ALLOWLIST: "changed" } }, [source], now), []);
  rememberSqlObservation(observation(["id"]), config, source, now);
  assert.deepEqual(recentSqlObservations(tenantId, { ...config, env: { ...config.env, PIPELINE_SQL_SOURCE_RO_PASSWORD: "fake-password-v2" } }, [source], now), []);
  rememberSqlObservation(observation(["id"]), config, source, now);
  assert.deepEqual(recentSqlObservations(tenantId, config, [{ ...source, config: { ...source.config, type: "api" } }], now), []);
  assert.equal(project([{ ...source, config: { ...source.config, type: "api" } }, mapping, job], [observation(["id"])]).source, "unverified");
});

test("observação SQL expira e não cruza tenant", () => {
  rememberSqlObservation(observation(["id"]), config, source, now);
  assert.deepEqual(recentSqlObservations(tenantId, config, [source], now + 15 * 60_000), []);
  assert.equal(project([source, mapping, job], [{ ...observation(["id"]), tenantId: "OUTRO" }]).source, "unverified");
});

test("leitura com falha ou rascunho não correspondente preserva observação válida", async () => {
  rememberSqlObservation(observation(["id"]), config, source, now);
  await assert.rejects(runSqlSourceRead(tenantId, config, source, async () => { throw new Error("fake read failed"); }));
  assert.deepEqual(recentSqlObservations(tenantId, config, [source], now)[0].fields, ["id"]);
  await runSqlSourceRead(tenantId, config, null, async () => ({ observation: observation(["valor"]) }));
  assert.deepEqual(recentSqlObservations(tenantId, config, [source], now)[0].fields, ["id"]);
  forgetSqlObservation(tenantId, sourceName);
});

test("segunda leitura simultânea do mesmo tenant é bloqueada e a trava libera em finally", async () => {
  let resolveRead;
  const held = runSqlSourceRead(tenantId, config, null,
    () => new Promise((resolve) => { resolveRead = resolve; }));
  await assert.rejects(runSqlSourceRead(tenantId, config, null,
    async () => ({ observation: observation(["id"]) })), SqlSourceReadBusyError);
  resolveRead({ observation: observation(["id"]) });
  await held;
  const next = await runSqlSourceRead(tenantId, config, null,
    async () => ({ observation: observation(["valor"]) }));
  assert.deepEqual(next.observation.fields, ["valor"]);
});

test("fontes Sheets e SQL com mesmo nome não sobrescrevem caches distintos", () => {
  const sheetDraft = { ...source, id: "source-sheets", config: { type: "google_sheets", connectionRef: "Google", objectRef: "Aba" } };
  const sheetConfig = { root: "C:\\fixture", allowlist: "sheets-v1", sourceNames: [sourceName], python: "python", worker: "worker" };
  const sheetObservation = { ...observation(["Aba"]), sourceType: "google_sheets", evidence: "sheets_header" };
  rememberSheetsObservation(sheetObservation, sheetConfig, sheetDraft, now);
  rememberSqlObservation(observation(["id"]), config, source, now);
  assert.deepEqual(recentSheetsObservations(tenantId, sheetConfig, [sheetDraft], now)[0].fields, ["Aba"]);
  assert.deepEqual(recentSqlObservations(tenantId, config, [source], now)[0].fields, ["id"]);
  forgetSqlObservation(tenantId, sourceName);
  assert.equal(recentSheetsObservations(tenantId, sheetConfig, [sheetDraft], now).length, 1);
  forgetSheetsObservation(tenantId, sourceName);
});
