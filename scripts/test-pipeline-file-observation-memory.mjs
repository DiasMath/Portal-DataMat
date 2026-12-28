import assert from "node:assert/strict";
import test from "node:test";
import { forgetFileObservation, recentFileObservations, rememberFileObservation,
  forgetSqlObservation, recentSqlObservations, rememberSqlObservation } from "../src/lib/pipelines/source-observation-memory.ts";
import { matchingSavedFileDraft, selectLocalFile, validateLocalFileResult } from "../src/lib/pipelines/local-file-source.ts";
import { validateConfigDrafts } from "../src/lib/pipelines/config-validation.ts";

const tenantId = "DEMO_ISOLADA";
const sourceName = "Metas CSV";
const now = Date.parse("2030-02-03T12:00:00.000Z");
const entry = { tenantId, sourceName, connectionRef: "Arquivo local", objectRef: "Metas",
  fileRef: "metas", relativePath: "tenant/metas.csv", delimiter: ";" };
const config = { root: "C:\\fixture", python: "python", worker: "worker", entries: [entry] };
const source = { id: "source-file", tenantId, kind: "source", name: sourceName, revision: 1,
  createdAt: "2030-02-01T00:00:00Z", updatedAt: "2030-02-01T00:00:00Z",
  config: { type: "file", connectionRef: entry.connectionRef, objectRef: entry.objectRef,
    fileRef: entry.fileRef, delimiter: ";" } };
const mapping = { ...source, id: "mapping-file", kind: "mapping", name: "Mapa Metas",
  config: { fields: [{ source: "Data", target: "Data" }, { source: "Meta", target: "Valor" }] } };
const job = { ...source, id: "job-file", kind: "job", name: "Metas",
  config: { mode: "full", sourceRef: sourceName, mappingRef: mapping.name, stgTable: "stg_metas" } };
const observation = (fields) => ({ schemaVersion: 1, tenantId, sourceName, sourceType: "file",
  evidence: "file_header", capturedAt: "2030-02-03T12:00:00.000Z", fields, complete: false });
const project = (drafts, observations) => validateConfigDrafts(tenantId, drafts, [], null, null, now, observations)
  .items.find((item) => item.id === "job-file").prevalidation;

test("vínculo ao rascunho exige correspondência única de tenant, nome e configuração", () => {
  const input = { tenantId, kind: source.kind, name: source.name, config: source.config };
  assert.equal(matchingSavedFileDraft(input, []), null);
  assert.equal(matchingSavedFileDraft(input, [source])?.id, source.id);
  assert.equal(matchingSavedFileDraft(input, [source, { ...source, id: "duplicate" }]), null);
  for (const changed of [
    { ...input, tenantId: "OTHER" }, { ...input, name: "Outra fonte" },
    { ...input, config: { ...source.config, delimiter: "," } },
  ]) assert.equal(matchingSavedFileDraft(changed, [source]), null);
});

test("cabeçalho CSV/TXT explícito alimenta validação efêmera e atualiza campos", () => {
  forgetFileObservation(tenantId, sourceName);
  assert.equal(project([source, mapping, job], recentFileObservations(tenantId, config, [source], now)).source, "unverified");
  rememberFileObservation(observation(["Data", "Meta"]), config, source, now);
  assert.equal(project([source, mapping, job], recentFileObservations(tenantId, config, [source], now)).source, "observed");
  rememberFileObservation(observation(["Data"]), config, source, now + 1);
  assert.deepEqual(project([source, mapping, job], recentFileObservations(tenantId, config, [source], now + 1)).missingSource, ["Meta"]);
  forgetFileObservation(tenantId, sourceName);
});

test("revisão, configuração, root, allowlist, entry e tipo inválidos não reutilizam o cabeçalho", () => {
  const changes = [
    { drafts: [{ ...source, revision: 2 }], config },
    { drafts: [{ ...source, id: "outro" }], config },
    { drafts: [{ ...source, config: { ...source.config, delimiter: "," } }], config },
    { drafts: [{ ...source, config: { ...source.config, type: "database" } }], config },
    { drafts: [source], config: { ...config, root: "C:\\different" } },
    { drafts: [source], config: { ...config, entries: [{ ...entry, relativePath: "tenant/other.csv" }] } },
    { drafts: [source], config: { ...config, entries: [] } },
    { drafts: [source, { ...source, id: "duplicate" }], config },
  ];
  for (const changed of changes) {
    rememberFileObservation(observation(["Data"]), config, source, now);
    assert.deepEqual(recentFileObservations(tenantId, changed.config, changed.drafts, now), []);
  }
  assert.deepEqual(recentFileObservations("OTHER", config, [source], now), []);
});

test("observação expira e leitura falha ou formulário não salvo não apagam evidência válida", () => {
  rememberFileObservation(observation(["Data"]), config, source, now);
  assert.throws(() => validateLocalFileResult({ status: "error" }, tenantId, sourceName, now));
  assert.throws(() => rememberFileObservation({ ...observation(["Meta"]), rows: [{ secret: "value" }] }, config, source, now));
  assert.throws(() => rememberFileObservation(observation(["Meta"]), config,
    { ...source, config: { ...source.config, delimiter: "," } }, now));
  assert.deepEqual(recentFileObservations(tenantId, config, [source], now)[0].fields, ["Data"]);
  // Um formulário não salvo não tem ID/revisão e a rota não chama rememberFileObservation.
  assert.deepEqual(recentFileObservations(tenantId, config, [source], now)[0].fields, ["Data"]);
  assert.deepEqual(recentFileObservations(tenantId, config, [source], now + 15 * 60_000), []);
});

test("delimitador declarado precisa coincidir com a allowlist local", () => {
  assert.equal(selectLocalFile({ tenantId, kind: source.kind, name: source.name, config: source.config }, config).entry.delimiter, ";");
  assert.throws(() => selectLocalFile({ tenantId, kind: source.kind, name: source.name,
    config: { ...source.config, delimiter: "," } }, config), /Delimitador diferente/);
  assert.equal(selectLocalFile({ tenantId, kind: source.kind, name: source.name,
    config: { type: "file", connectionRef: entry.connectionRef, objectRef: entry.objectRef, fileRef: entry.fileRef } }, config).entry.delimiter, ";");
  const commaConfig = { ...config, entries: [{ ...entry, delimiter: "," }] };
  const withoutDelimiter = { tenantId, kind: source.kind, name: source.name,
    config: { type: "file", connectionRef: entry.connectionRef, objectRef: entry.objectRef, fileRef: entry.fileRef } };
  assert.throws(() => selectLocalFile(withoutDelimiter, commaConfig), /Delimitador diferente/);
  assert.equal(selectLocalFile({ ...withoutDelimiter,
    config: { ...withoutDelimiter.config, delimiter: "," } }, commaConfig).entry.delimiter, ",");
});

test("cache tipado de arquivo não substitui SQL de mesmo nome", () => {
  const sqlSource = { ...source, id: "source-sql", config: { type: "database", connectionRef: "SQL", objectRef: "Metas" } };
  const sqlConfig = { python: "python", worker: "worker", env: { PIPELINE_SQL_SOURCE_ALLOWLIST: "metas" } };
  rememberFileObservation(observation(["Data"]), config, source, now);
  rememberSqlObservation({ ...observation(["id"]), sourceType: "database", evidence: "sql_table_metadata" }, sqlConfig, sqlSource, now);
  assert.deepEqual(recentFileObservations(tenantId, config, [source], now)[0].fields, ["Data"]);
  assert.deepEqual(recentSqlObservations(tenantId, sqlConfig, [sqlSource], now)[0].fields, ["id"]);
  forgetFileObservation(tenantId, sourceName);
  forgetSqlObservation(tenantId, sourceName);
});
