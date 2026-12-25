import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localDriveConfig, matchingSavedDriveDraft, normalizeLocalDriveInput, readLocalDriveHeader, validateLocalDriveResult } from "../src/lib/pipelines/local-drive-source.ts";
import { forgetDriveObservation, recentDriveObservations, rememberDriveObservation } from "../src/lib/pipelines/source-observation-memory.ts";
import { validateConfigDrafts } from "../src/lib/pipelines/config-validation.ts";

const tenantId = "DEMO_ISOLADA", sourceName = "Relatorio Drive";
const entry = { connectionRef: "Google", objectRef: "Relatorio", googleFileRef: "arquivo_demo",
  spreadsheetId: "abcdefgh1234567890XYZ", sheetRange: "Dados!A:D", credentialRef: ".secrets/google_credentials.json" };
const now = Date.parse("2030-02-03T12:00:00.000Z");
const config = { tenantId, root: "C:\\fixture", python: "python", worker: "worker", allowlist: JSON.stringify({ [tenantId]: { [sourceName]: entry } }),
  credentialVersion: "1:100", entries: { [sourceName]: entry } };
const source = { id: "drive-source", tenantId, kind: "source", name: sourceName, revision: 1,
  createdAt: "2030-02-01T00:00:00Z", updatedAt: "2030-02-01T00:00:00Z",
  config: { type: "google_drive", connectionRef: "Google", objectRef: "Relatorio", googleFileRef: "arquivo_demo" } };
const mapping = { ...source, id: "drive-mapping", kind: "mapping", name: "Mapa Drive",
  config: { fields: [{ source: "Data", target: "Data" }, { source: "Meta", target: "Valor" }] } };
const job = { ...source, id: "drive-job", kind: "job", name: "Leitura Drive",
  config: { mode: "full", jobType: "google_drive", sourceRef: sourceName, mappingRef: mapping.name, stgTable: "stg_drive" } };
const observation = (fields) => ({ schemaVersion: 1, tenantId, sourceName, sourceType: "google_drive",
  evidence: "drive_header", capturedAt: "2030-02-03T12:00:00.000Z", fields, complete: false });
const project = (drafts, observed) => validateConfigDrafts(tenantId, drafts, [], null, null, now, observed)
  .items.find((item) => item.id === job.id).prevalidation;

test("capability local exige opt-in, root e allowlist fechada por tenant", () => {
  const root = mkdtempSync(join(tmpdir(), "pipeline-drive-header-"));
  try {
    const python = process.platform === "win32" ? join(root, ".venv", "Scripts", "python.exe") : join(root, ".venv", "bin", "python");
    mkdirSync(join(root, ".secrets"), { recursive: true });
    mkdirSync(join(python, ".."), { recursive: true });
    writeFileSync(python, "");
    writeFileSync(join(root, ".secrets", "google_credentials.json"), "{}");
    const env = { NODE_ENV: "development", PIPELINE_LOCAL_DRIVE_HEADER_ENABLED: "yes",
      PIPELINE_LOCAL_PREVIEW_ROOT: root, PIPELINE_LOCAL_DRIVE_HEADER_ALLOWLIST: config.allowlist };
    const local = localDriveConfig(tenantId, env);
    assert.ok(local);
    assert.deepEqual(Object.keys(local.entries), [sourceName]);
    assert.equal(localDriveConfig("OTHER", env), null);
    assert.equal(localDriveConfig(tenantId, { ...env, NODE_ENV: "production" }), null);
    assert.equal(localDriveConfig(tenantId, { ...env, PIPELINE_LOCAL_DRIVE_HEADER_ENABLED: "no" }), null);
    assert.equal(localDriveConfig(tenantId, { ...env, PIPELINE_LOCAL_DRIVE_HEADER_ALLOWLIST: JSON.stringify({ [tenantId]: { [sourceName]: { ...entry, credentialRef: "other.json" } } }) }), null);
    assert.equal(localDriveConfig(tenantId, { ...env, PIPELINE_LOCAL_DRIVE_HEADER_ALLOWLIST: JSON.stringify({ [tenantId]: { [sourceName]: { ...entry, sheetRange: "Dados!A:ZZ" } } }) }), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("POST aceita apenas alias, e cache exige um source draft salvo e compatível", () => {
  const input = { tenantId, sourceName };
  assert.deepEqual(normalizeLocalDriveInput(input, config), input);
  for (const bad of [{ tenantId: "OTHER", sourceName }, { tenantId, sourceName: "Outro" },
    { ...input, fileId: entry.spreadsheetId }]) assert.throws(() => normalizeLocalDriveInput(bad, config));
  assert.equal(matchingSavedDriveDraft(input, config, []), null);
  assert.equal(matchingSavedDriveDraft(input, config, [source])?.id, source.id);
  assert.equal(matchingSavedDriveDraft(input, config, [source, { ...source, id: "duplicate" }]), null);
  assert.equal(matchingSavedDriveDraft(input, config, [{ ...source, config: { ...source.config, googleFileRef: "outro" } }]), null);
  assert.equal(matchingSavedDriveDraft(input, config, [{ ...source, config: { ...source.config, sheetRangeRef: "outra faixa" } }]), null);
  assert.equal(matchingSavedDriveDraft(input, config, [{ ...source, tenantId: "OTHER" }]), null);
});

test("somente fields entram na validação; mudança de revisão, config, allowlist e credencial invalida", () => {
  forgetDriveObservation(tenantId, sourceName);
  assert.equal(project([source, mapping, job], recentDriveObservations(tenantId, config, [source], now)).source, "unverified");
  rememberDriveObservation(observation(["Data", "Meta"]), config, source, now);
  assert.equal(project([source, mapping, job], recentDriveObservations(tenantId, config, [source], now)).source, "observed");
  assert.deepEqual(project([source, mapping, job], recentDriveObservations(tenantId, config, [source], now)).missingSource, []);
  for (const change of [
    { drafts: [{ ...source, revision: 2 }], config },
    { drafts: [{ ...source, config: { ...source.config, googleFileRef: "outro" } }], config },
    { drafts: [source], config: { ...config, root: "C:\\other" } },
    { drafts: [source], config: { ...config, credentialVersion: "2:100" } },
    { drafts: [source], config: { ...config, entries: { [sourceName]: { ...entry, spreadsheetId: "otherfile1234567890" } } } },
  ]) {
    rememberDriveObservation(observation(["Data"]), config, source, now);
    assert.deepEqual(recentDriveObservations(tenantId, change.config, change.drafts, now), []);
  }
  assert.throws(() => rememberDriveObservation({ ...observation(["Data"]), rows: [{ secret: "value" }] }, config, source, now));
  forgetDriveObservation(tenantId, sourceName);
});

test("resultado e expiração rejeitam conteúdo extra, segredos e evidência antiga", () => {
  assert.deepEqual(validateLocalDriveResult(observation(["Data"]), { tenantId, sourceName }, now).fields, ["Data"]);
  for (const bad of [
    { ...observation(["Data"]), rows: [{ Data: "value" }] },
    { ...observation(["Data"]), sourceType: "google_sheets" },
    { ...observation(["=A2"]) },
    { ...observation(["Data"]), tenantId: "OTHER" },
  ]) assert.throws(() => validateLocalDriveResult(bad, { tenantId, sourceName }, now));
  rememberDriveObservation(observation(["Data"]), config, source, now);
  assert.deepEqual(recentDriveObservations(tenantId, config, [source], now + 15 * 60_000), []);
});

test("worker falso retorna cabeçalho limitado e erro binário sanitizado", async () => {
  const root = mkdtempSync(join(tmpdir(), "pipeline-drive-worker-"));
  try {
    const worker = join(root, "worker.mjs");
    writeFileSync(worker, `console.log(JSON.stringify({schemaVersion:1,tenantId:'${tenantId}',sourceName:'${sourceName}',sourceType:'google_drive',evidence:'drive_header',capturedAt:new Date().toISOString(),fields:['Data'],complete:false}));`);
    const fake = { ...config, root, python: process.execPath, worker };
    const result = await readLocalDriveHeader(fake, { tenantId, sourceName });
    assert.deepEqual(result.fields, ["Data"]);
    writeFileSync(worker, `console.log(JSON.stringify({status:'error',errorCode:'DRIVE_BINARY_HEADER_UNAVAILABLE'}));process.exitCode=2;`);
    await assert.rejects(readLocalDriveHeader(fake, { tenantId, sourceName }), (error) => {
      assert.equal(error.status, 422);
      assert.equal(error.errorCode, "DRIVE_BINARY_HEADER_UNAVAILABLE");
      assert.equal(String(error).includes(entry.spreadsheetId), false);
      return true;
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
