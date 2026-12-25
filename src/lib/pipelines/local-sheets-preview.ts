import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { localSheetsConfig, type LocalSheetsConfig } from "./local-sheets-source.ts";

export class LocalSheetsPreviewError extends Error {
  readonly status: number;
  readonly errorCode?: string;
  constructor(status: number, message: string, errorCode?: string) { super(message); this.status = status; this.errorCode = errorCode; }
}
export type SheetsPreviewInput = { tenantId: string; sourceName: string; rows: number };
export type SheetsPreviewResult = {
  status: "ok"; sourceName: string; sourceType: "google_sheets";
  columns: { name: string; dtype: string }[];
  rows: Record<string, string | number | boolean | null>[];
  rowCount: number; truncated: boolean;
  timingsMs: { total: number; fetch: number; mapping: number };
  sourcePrevalidation: { state: "observed"; sourceFields: string[]; missingSource: string[]; nullableTargets: string[] };
};
export type SheetsPreviewConfig = LocalSheetsConfig & { previewWorker: string };
const tenantPattern = /^[A-Za-z0-9_-]{1,64}$/;
const safeLabel = /^[\p{L}\p{N}_][\p{L}\p{N} _./-]{0,119}$/u;
const longToken = /[A-Za-z0-9_-]{48,}/;

export function localSheetsPreviewConfig(tenantId: string, env: NodeJS.ProcessEnv = process.env): SheetsPreviewConfig | null {
  const config = localSheetsConfig(tenantId, env);
  if (!config) return null;
  const previewWorker = join(process.cwd(), "tools", "pipelines-agent", "local_sheets_preview.py");
  return existsSync(previewWorker) ? { ...config, previewWorker } : null;
}

export function normalizeSheetsPreviewInput(value: unknown, config: SheetsPreviewConfig): SheetsPreviewInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LocalSheetsPreviewError(400, "Pedido de prévia inválido.");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).sort().join(",") !== "rows,sourceName,tenantId"
      || typeof input.tenantId !== "string" || !tenantPattern.test(input.tenantId)
      || typeof input.sourceName !== "string" || !config.sourceNames.includes(input.sourceName)
      || !Number.isSafeInteger(input.rows) || (input.rows as number) < 1 || (input.rows as number) > 20) {
    throw new LocalSheetsPreviewError(400, "Fonte ou limite da prévia inválido.");
  }
  return { tenantId: input.tenantId, sourceName: input.sourceName, rows: input.rows as number };
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}
function names(value: unknown, max: number): string[] {
  if (!Array.isArray(value) || value.length > max) throw new LocalSheetsPreviewError(502, "Resposta inválida da prévia Sheets.");
  const seen = new Set<string>();
  return value.map((item) => {
    if (typeof item !== "string" || !item.trim() || item !== item.trim() || !safeLabel.test(item) || longToken.test(item)) throw new LocalSheetsPreviewError(502, "Resposta inválida da prévia Sheets.");
    const key = item.normalize("NFKC").toLocaleLowerCase("pt-BR");
    if (seen.has(key)) throw new LocalSheetsPreviewError(502, "Resposta inválida da prévia Sheets.");
    seen.add(key); return item;
  });
}

export function validateSheetsPreviewResult(value: unknown, input: SheetsPreviewInput): SheetsPreviewResult {
  const invalid = () => new LocalSheetsPreviewError(502, "Resposta inválida da prévia Sheets.");
  if (!record(value) || Object.keys(value).sort().join(",") !== "columns,rowCount,rows,sourceName,sourcePrevalidation,sourceType,status,timingsMs,truncated"
      || value.status !== "ok" || value.sourceName !== input.sourceName || value.sourceType !== "google_sheets"
      || !Array.isArray(value.columns) || value.columns.length < 1 || value.columns.length > 50
      || !Array.isArray(value.rows) || value.rows.length > input.rows || value.rowCount !== value.rows.length
      || typeof value.truncated !== "boolean" || !record(value.timingsMs) || !record(value.sourcePrevalidation)) throw invalid();
  const columnNames = new Set<string>();
  for (const column of value.columns) {
    if (!record(column) || Object.keys(column).sort().join(",") !== "dtype,name"
        || typeof column.name !== "string" || !safeLabel.test(column.name) || longToken.test(column.name)
        || typeof column.dtype !== "string" || !column.dtype || column.dtype.length > 80 || columnNames.has(column.name)) throw invalid();
    columnNames.add(column.name);
  }
  for (const row of value.rows) {
    if (!record(row) || Object.keys(row).length !== columnNames.size || Object.keys(row).some((name) => !columnNames.has(name))) throw invalid();
    for (const cell of Object.values(row)) {
      if (cell === null || typeof cell === "boolean") continue;
      if (typeof cell === "string" && cell.length <= 4096) continue;
      if (typeof cell === "number" && Number.isFinite(cell)) continue;
      throw invalid();
    }
  }
  if (Object.keys(value.timingsMs).sort().join(",") !== "fetch,mapping,total"
      || Object.values(value.timingsMs).some((time) => typeof time !== "number" || !Number.isFinite(time) || time < 0 || time > 45_000)) throw invalid();
  const pre = value.sourcePrevalidation;
  if (Object.keys(pre).sort().join(",") !== "missingSource,nullableTargets,sourceFields,state" || pre.state !== "observed") throw invalid();
  names(pre.sourceFields, 50);
  if (names(pre.missingSource, 50).length || names(pre.nullableTargets, 50).some((name) => !columnNames.has(name))) throw invalid();
  if (JSON.stringify(value).length > 300_000) throw invalid();
  return value as SheetsPreviewResult;
}

export async function runLocalSheetsPreview(config: SheetsPreviewConfig, input: SheetsPreviewInput): Promise<SheetsPreviewResult> {
  if (!config.sourceNames.includes(input.sourceName)) throw new LocalSheetsPreviewError(403, "Fonte Sheets não autorizada.");
  const worker = await new Promise<{ stdout: string; exitCode: number | null }>((resolveOutput, reject) => {
    const childEnv: NodeJS.ProcessEnv = {
      NODE_ENV: "development", PATH: process.env.PATH, Path: process.env.Path,
      SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT,
      TEMP: process.env.TEMP, TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE,
      APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
      PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1",
      PYTHONIOENCODING: "utf-8",
      PIPELINE_LOCAL_SHEETS_ALLOWLIST: config.allowlist,
    };
    const child = spawn(config.python, [config.previewWorker, "--root", config.root,
      "--tenant", input.tenantId, "--source", input.sourceName, "--rows", String(input.rows), "--connect"], {
      cwd: process.cwd(), env: childEnv, windowsHide: true, shell: false, stdio: ["ignore", "pipe", "ignore"],
    });
    let output = "", settled = false;
    const finish = (error?: Error, exitCode: number | null = null) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolveOutput({ stdout: output, exitCode });
    };
    const timer = setTimeout(() => { child.kill(); finish(new LocalSheetsPreviewError(502, "Prévia Sheets excedeu o tempo.")); }, 45_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { output += chunk; if (Buffer.byteLength(output, "utf8") > 300_000) { child.kill(); finish(new LocalSheetsPreviewError(502, "Prévia Sheets excedeu o limite.")); } });
    child.on("error", () => finish(new LocalSheetsPreviewError(503, "Worker Sheets indisponível.")));
    child.on("close", (code) => finish(undefined, code));
  });
  let value: unknown;
  try { value = JSON.parse(worker.stdout); } catch { throw new LocalSheetsPreviewError(502, "Resposta inválida da prévia Sheets."); }
  if (worker.exitCode === 2 && record(value) && value.status === "error" && typeof value.errorCode === "string" && /^[A-Z_]{1,50}$/.test(value.errorCode)) {
    const code = value.errorCode;
    throw new LocalSheetsPreviewError(code === "MAPPING_SOURCE_MISSING" ? 422 : 502,
      code === "MAPPING_SOURCE_MISSING" ? "O cabeçalho não contém todos os campos do mapping." : "Não foi possível ler ou mapear a amostra da planilha.", code);
  }
  if (worker.exitCode !== 0) throw new LocalSheetsPreviewError(502, "Worker Sheets não concluiu a prévia.");
  return validateSheetsPreviewResult(value, input);
}
