import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { normalizeSourceObservation, type SourceObservation } from "./source-prevalidation.ts";

export class LocalSheetsError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export type LocalSheetsResult = SourceObservation & {
  sourceType: "google_sheets"; evidence: "sheets_header"; complete: false;
  mappingState: "observed" | "unverified"; missingSource: string[];
};
export type LocalSheetsConfig = { root: string; python: string; worker: string; sourceNames: string[]; allowlist: string };

const tenantPattern = /^[A-Za-z0-9_-]{1,64}$/;
const namePattern = /^[\p{L}\p{N}_][\p{L}\p{N} _.-]{0,99}$/u;
const sheetIdPattern = /^[A-Za-z0-9_-]{20,150}$/;
const sheetRangePattern = /^[A-Za-z_][A-Za-z0-9_ ]{0,79}![A-Z]{1,2}1?:[A-Z]{1,2}(?:[1-9]\d{0,6})?$/;

function entriesForTenant(tenantId: string, raw: string): string[] {
  if (!tenantPattern.test(tenantId) || Buffer.byteLength(raw, "utf8") > 16_384) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    const sources = (parsed as Record<string, unknown>)[tenantId];
    if (!sources || typeof sources !== "object" || Array.isArray(sources) || Object.keys(sources).length > 50) return [];
    const names: string[] = [];
    for (const [name, value] of Object.entries(sources)) {
      if (!namePattern.test(name) || /[A-Za-z0-9_-]{48,}/.test(name) || !value || typeof value !== "object" || Array.isArray(value)) return [];
      const entry = value as Record<string, unknown>;
      if (Object.keys(entry).sort().join(",") !== "credentialRef,jobName,sheetRange,spreadsheetId"
          || typeof entry.jobName !== "string" || !namePattern.test(entry.jobName) || /[A-Za-z0-9_-]{48,}/.test(entry.jobName)
          || typeof entry.spreadsheetId !== "string" || !sheetIdPattern.test(entry.spreadsheetId)
          || typeof entry.sheetRange !== "string" || !sheetRangePattern.test(entry.sheetRange)
          || entry.credentialRef !== ".secrets/google_credentials.json") return [];
      names.push(name);
    }
    return names.sort();
  } catch { return []; }
}

export function localSheetsConfig(tenantId: string, env: NodeJS.ProcessEnv = process.env): LocalSheetsConfig | null {
  if (env.NODE_ENV !== "development" || env.PIPELINE_LOCAL_SHEETS_ENABLED !== "yes") return null;
  const allowlist = env.PIPELINE_LOCAL_SHEETS_ALLOWLIST ?? "";
  const sourceNames = entriesForTenant(tenantId, allowlist);
  const root = env.PIPELINE_LOCAL_PREVIEW_ROOT;
  if (!sourceNames.length || !root || !isAbsolute(root)) return null;
  const canonical = resolve(root);
  const python = process.platform === "win32" ? join(canonical, ".venv", "Scripts", "python.exe") : join(canonical, ".venv", "bin", "python");
  const worker = join(process.cwd(), "tools", "pipelines-agent", "local_sheets_header.py");
  if (!existsSync(python) || !existsSync(worker) || !existsSync(join(canonical, ".secrets", "google_credentials.json"))
      || !existsSync(join(canonical, "tenants", tenantId, "pipelines", "jobs.py"))) return null;
  return { root: canonical, python, worker, sourceNames, allowlist };
}

export function normalizeLocalSheetsInput(value: unknown, config: LocalSheetsConfig): { tenantId: string; sourceName: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LocalSheetsError(400, "Pedido inválido.");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).sort().join(",") !== "sourceName,tenantId"
      || typeof input.tenantId !== "string" || !tenantPattern.test(input.tenantId)
      || typeof input.sourceName !== "string" || !config.sourceNames.includes(input.sourceName)) {
    throw new LocalSheetsError(400, "Fonte Google Sheets não autorizada.");
  }
  return { tenantId: input.tenantId, sourceName: input.sourceName };
}

export function validateLocalSheetsResult(value: unknown, input: { tenantId: string; sourceName: string }): LocalSheetsResult {
  const invalid = () => new LocalSheetsError(502, "Metadados da planilha inválidos.");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).sort().join(",") !== "capturedAt,complete,evidence,fields,mappingState,missingSource,schemaVersion,sourceName,sourceType,tenantId"
      || raw.tenantId !== input.tenantId || raw.sourceName !== input.sourceName
      || raw.sourceType !== "google_sheets" || raw.evidence !== "sheets_header" || raw.complete !== false
      || (raw.mappingState !== "observed" && raw.mappingState !== "unverified")
      || !Array.isArray(raw.fields) || raw.fields.length < 1 || raw.fields.length > 50
      || !Array.isArray(raw.missingSource) || raw.missingSource.length > 50
      || raw.mappingState === "unverified" && raw.missingSource.length > 0) throw invalid();
  let observation: SourceObservation;
  try {
    observation = normalizeSourceObservation({
      schemaVersion: raw.schemaVersion, tenantId: raw.tenantId, sourceName: raw.sourceName,
      sourceType: raw.sourceType, evidence: raw.evidence, capturedAt: raw.capturedAt,
      fields: raw.fields, complete: raw.complete,
    });
  } catch { throw invalid(); }
  const seen = new Set<string>();
  for (const value of raw.missingSource) {
    if (typeof value !== "string" || !/^[\p{L}\p{N}_][\p{L}\p{N} _./-]{0,119}$/u.test(value)
        || /[A-Za-z0-9_-]{48,}/.test(value) || seen.has(value.normalize("NFKC").toLocaleLowerCase("pt-BR"))) throw invalid();
    seen.add(value.normalize("NFKC").toLocaleLowerCase("pt-BR"));
  }
  const age = Date.now() - Date.parse(observation.capturedAt);
  if (age < -300_000 || age > 60_000) throw invalid();
  return { ...observation, sourceType: "google_sheets", evidence: "sheets_header", complete: false,
    mappingState: raw.mappingState, missingSource: raw.missingSource as string[] };
}

export async function readLocalSheetsHeader(config: LocalSheetsConfig, input: { tenantId: string; sourceName: string }): Promise<LocalSheetsResult> {
  if (!config.sourceNames.includes(input.sourceName)) throw new LocalSheetsError(403, "Fonte não autorizada.");
  const output = await new Promise<string>((resolveOutput, reject) => {
    const childEnv: NodeJS.ProcessEnv = {
      NODE_ENV: "development", PATH: process.env.PATH, Path: process.env.Path,
      SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT,
      TEMP: process.env.TEMP, TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE,
      APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
      PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1",
      PYTHONIOENCODING: "utf-8",
      PIPELINE_LOCAL_SHEETS_ALLOWLIST: config.allowlist,
    };
    const child = spawn(config.python, [config.worker, "--root", config.root, "--tenant", input.tenantId,
      "--source", input.sourceName, "--connect"], { cwd: process.cwd(), env: childEnv,
      windowsHide: true, shell: false, stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "", settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolveOutput(stdout);
    };
    const timer = setTimeout(() => { child.kill(); finish(new LocalSheetsError(502, "Leitura do cabeçalho excedeu o tempo.")); }, 25_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; if (Buffer.byteLength(stdout, "utf8") > 16_384) { child.kill(); finish(new LocalSheetsError(502, "Resposta da planilha excedeu o limite.")); } });
    child.on("error", () => finish(new LocalSheetsError(503, "Leitor Google Sheets indisponível.")));
    child.on("close", (code) => { if (code === 0) finish(); else finish(new LocalSheetsError(502, "Cabeçalho da planilha indisponível.")); });
  });
  let value: unknown;
  try { value = JSON.parse(output); } catch { throw new LocalSheetsError(502, "Resposta da planilha inválida."); }
  return validateLocalSheetsResult(value, input);
}
