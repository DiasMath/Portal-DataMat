import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalSheetsError, localSheetsConfig, normalizeLocalSheetsInput, readLocalSheetsHeader, validateLocalSheetsResult } from "../src/lib/pipelines/local-sheets-source.ts";

const sourceName = "Metas Vendedor";
const config = { root: "C:\\fixture", python: process.execPath, worker: "", sourceNames: [sourceName], allowlist: "{}" };
const input = { tenantId: "DEMO", sourceName };
const result = () => ({ schemaVersion: 1, tenantId: "DEMO", sourceName, sourceType: "google_sheets",
  evidence: "sheets_header", capturedAt: new Date().toISOString(), fields: ["Carimbo de data/hora", "Nome Vendedor", "Mês"],
  missingSource: ["Meta"], mappingState: "observed", complete: false });

test("capability só liga em desenvolvimento com allowlist e origem local", () => {
  assert.equal(localSheetsConfig("DEMO", { NODE_ENV: "production", PIPELINE_LOCAL_SHEETS_ENABLED: "yes" }), null);
  assert.equal(localSheetsConfig("DEMO", { NODE_ENV: "development", PIPELINE_LOCAL_SHEETS_ENABLED: "no" }), null);
  assert.equal(localSheetsConfig("DEMO", { NODE_ENV: "development", PIPELINE_LOCAL_SHEETS_ENABLED: "yes" }), null);
});

test("entrada aceita somente fonte autorizada, sem planilha/credencial no corpo", () => {
  assert.deepEqual(normalizeLocalSheetsInput(input, config), input);
  for (const bad of [
    { ...input, sourceName: "Outra" },
    { ...input, spreadsheetId: "12345678901234567890" },
    { ...input, credentials: "secret" },
    { ...input, tenantId: "../DEMO" },
  ]) assert.throws(() => normalizeLocalSheetsInput(bad, config), LocalSheetsError);
});

test("validador aceita campos Unicode e rejeita linhas, segredos e fonte trocada", () => {
  assert.deepEqual(validateLocalSheetsResult(result(), input).fields, ["Carimbo de data/hora", "Nome Vendedor", "Mês"]);
  for (const bad of [
    { ...result(), sourceName: "Outra" },
    { ...result(), spreadsheetId: "12345678901234567890" },
    { ...result(), rows: [["linha privada"]] },
    { ...result(), fields: ["eyJabcdefghijabcdefghijabcdefghijabcdefghijabcdefghijabcdefghij"] },
    { ...result(), mappingState: "unverified", missingSource: ["Meta"] },
  ]) assert.throws(() => validateLocalSheetsResult(bad, input), LocalSheetsError);
});

test("worker falso não acessa Google e retorna somente metadados do cabeçalho", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sheets-header-test-"));
  try {
    const worker = join(dir, "fake-worker.mjs");
    writeFileSync(worker, `console.log(JSON.stringify({schemaVersion:1,tenantId:'DEMO',sourceName:'Metas Vendedor',sourceType:'google_sheets',evidence:'sheets_header',capturedAt:new Date().toISOString(),fields:['Data','Vendedor','Meta'],missingSource:[],mappingState:'observed',complete:false}));`);
    const metadata = await readLocalSheetsHeader({ ...config, worker }, input);
    assert.deepEqual(metadata.fields, ["Data", "Vendedor", "Meta"]);
    assert.equal(JSON.stringify(metadata).includes("spreadsheetId"), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
