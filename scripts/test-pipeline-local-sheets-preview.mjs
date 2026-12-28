import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalSheetsPreviewError, localSheetsPreviewConfig, normalizeSheetsPreviewInput,
  runLocalSheetsPreview, validateSheetsPreviewResult } from "../src/lib/pipelines/local-sheets-preview.ts";

const sourceName = "Fonte Carga STG File Metas Vendedor";
const config = { root: "C:\\fixture", python: process.execPath, worker: "", previewWorker: "", sourceNames: [sourceName], allowlist: "{}" };
const input = { tenantId: "DEMO", sourceName, rows: 5 };
const result = () => ({ status: "ok", sourceName, sourceType: "google_sheets",
  columns: [{ name: "Data", dtype: "object" }, { name: "Vendedor", dtype: "object" }, { name: "Valor", dtype: "object" }],
  rows: [{ Data: "2026-01-01", Vendedor: "Teste A", Valor: "100" }], rowCount: 1, truncated: false,
  timingsMs: { total: 100, fetch: 50, mapping: 50 },
  sourcePrevalidation: { state: "observed", sourceFields: ["Carimbo de data/hora", "Data", "Vendedor", "Meta"],
    missingSource: [], nullableTargets: [] } });

test("capability desliga sem flag local e input aceita só fonte/limite permitido", () => {
  assert.equal(localSheetsPreviewConfig("DEMO", { NODE_ENV: "production", PIPELINE_LOCAL_SHEETS_ENABLED: "yes" }), null);
  assert.deepEqual(normalizeSheetsPreviewInput(input, config), input);
  for (const bad of [
    { ...input, rows: 21 }, { ...input, sourceName: "Outra" },
    { ...input, sheetRange: "Outra!A:Z" }, { ...input, spreadsheetId: "12345678901234567890" },
  ]) assert.throws(() => normalizeSheetsPreviewInput(bad, config), LocalSheetsPreviewError);
});

test("resposta estrita aceita colunas mapeadas e rejeita dados extras/segredos", () => {
  assert.deepEqual(validateSheetsPreviewResult(result(), input).rows[0], result().rows[0]);
  const withNullable = { ...result(), sourcePrevalidation: { ...result().sourcePrevalidation, nullableTargets: ["Valor"] } };
  assert.deepEqual(validateSheetsPreviewResult(withNullable, input).sourcePrevalidation.nullableTargets, ["Valor"]);
  for (const bad of [
    { ...result(), rows: [{ Data: "x", Vendedor: "y", Valor: "z", token: "secret" }] },
    { ...result(), rows: [{ Data: { secret: "x" }, Vendedor: "y", Valor: "z" }] },
    { ...result(), spreadsheetId: "12345678901234567890" },
    { ...result(), sourcePrevalidation: { ...result().sourcePrevalidation, sourceFields: ["eyJabcdefghijabcdefghijabcdefghijabcdefghijabcdefghijabcdefghij"] } },
    { ...result(), rowCount: 2 },
    { ...result(), sourcePrevalidation: { ...result().sourcePrevalidation, nullableTargets: ["Segredo"] } },
  ]) assert.throws(() => validateSheetsPreviewResult(bad, input), LocalSheetsPreviewError);
});

test("worker falso retorna tabela limitada e erro fechado de mapping", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sheets-preview-test-"));
  try {
    const worker = join(dir, "fake-worker.mjs");
    writeFileSync(worker, `console.log(JSON.stringify(${JSON.stringify(result())}));`);
    const observed = await runLocalSheetsPreview({ ...config, previewWorker: worker }, input);
    assert.equal(observed.rowCount, 1);
    assert.equal(JSON.stringify(observed).includes("spreadsheetId"), false);
    writeFileSync(worker, `console.log(JSON.stringify({status:'error',errorCode:'MAPPING_SOURCE_MISSING'}));process.exitCode=2;`);
    await assert.rejects(runLocalSheetsPreview({ ...config, previewWorker: worker }, input),
      (error) => error instanceof LocalSheetsPreviewError && error.status === 422 && error.errorCode === "MAPPING_SOURCE_MISSING");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
