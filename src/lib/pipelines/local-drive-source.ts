import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import type { ConfigDraft } from "./config-draft";
import { normalizeSourceObservation, type SourceObservation } from "./source-prevalidation";

export class LocalDriveError extends Error {
  readonly status: number;
  readonly errorCode?: string;
  constructor(status: number, message: string, errorCode?: string) { super(message); this.status = status; this.errorCode = errorCode; }
}
export type LocalDriveEntry = { connectionRef: string; objectRef: string; googleFileRef: string;
  spreadsheetId: string; sheetRange: string; credentialRef: ".secrets/google_credentials.json" };
export type LocalDriveConfig = { tenantId: string; root: string; python: string; worker: string; allowlist: string;
  credentialVersion: string; entries: Record<string, LocalDriveEntry> };

const tenantPattern = /^[A-Za-z0-9_-]{1,64}$/;
const namePattern = /^[\p{L}\p{N}_][\p{L}\p{N} _.-]{0,99}$/u;
const idPattern = /^[A-Za-z0-9_-]{8,128}$/;
const rangePattern = /^[A-Za-z_][A-Za-z0-9_ ]{0,79}!([A-Z]{1,2})1?:([A-Z]{1,2})(?:[1-9]\d{0,6})?$/;
const alias = (value: unknown): value is string => typeof value === "string" && namePattern.test(value)
  && !/[A-Za-z0-9_-]{48,}/.test(value);
const columnNumber = (value: string) => [...value].reduce((number, letter) => number * 26 + letter.charCodeAt(0) - 64, 0);
const allowedDraftKeys = new Set(["type", "connectionRef", "objectRef", "googleFileRef", "authKind"]);

export function localDriveConfig(tenantId: string, env: NodeJS.ProcessEnv = process.env): LocalDriveConfig | null {
  if (!tenantPattern.test(tenantId) || env.NODE_ENV !== "development" || env.PIPELINE_LOCAL_DRIVE_HEADER_ENABLED !== "yes") return null;
  const allowlist = env.PIPELINE_LOCAL_DRIVE_HEADER_ALLOWLIST ?? "";
  if (Buffer.byteLength(allowlist, "utf8") > 16_384) return null;
  let entries: Record<string, LocalDriveEntry>;
  try {
    const parsed: unknown = JSON.parse(allowlist);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || Object.keys(parsed).length > 50) return null;
    const sources = (parsed as Record<string, unknown>)[tenantId];
    if (!sources || typeof sources !== "object" || Array.isArray(sources) || !Object.keys(sources).length || Object.keys(sources).length > 50) return null;
    entries = {};
    for (const [name, value] of Object.entries(sources)) {
      if (!alias(name) || !value || typeof value !== "object" || Array.isArray(value)) return null;
      const entry = value as Record<string, unknown>;
      const range = typeof entry.sheetRange === "string" ? rangePattern.exec(entry.sheetRange) : null;
      if (Object.keys(entry).sort().join(",") !== "connectionRef,credentialRef,googleFileRef,objectRef,sheetRange,spreadsheetId"
          || !alias(entry.connectionRef) || !alias(entry.objectRef) || !alias(entry.googleFileRef)
          || typeof entry.spreadsheetId !== "string" || !idPattern.test(entry.spreadsheetId)
          || !range || columnNumber(range[1]) < 1 || columnNumber(range[2]) > 50
          || columnNumber(range[1]) > columnNumber(range[2])
          || entry.credentialRef !== ".secrets/google_credentials.json") return null;
      entries[name] = entry as LocalDriveEntry;
    }
  } catch { return null; }
  const root = env.PIPELINE_LOCAL_PREVIEW_ROOT;
  if (!root || !isAbsolute(root)) return null;
  const canonical = resolve(root);
  const python = process.platform === "win32" ? join(canonical, ".venv", "Scripts", "python.exe") : join(canonical, ".venv", "bin", "python");
  const worker = join(process.cwd(), "tools", "pipelines-agent", "local_drive_header.py");
  const credential = join(canonical, ".secrets", "google_credentials.json");
  if (![python, worker, credential].every(existsSync)) return null;
  let credentialVersion: string;
  try { const stat = statSync(credential); credentialVersion = `${stat.mtimeMs}:${stat.size}`; }
  catch { return null; }
  return { tenantId, root: canonical, python, worker, allowlist, credentialVersion, entries };
}

export function normalizeLocalDriveInput(value: unknown, config: LocalDriveConfig): { tenantId: string; sourceName: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LocalDriveError(400, "Pedido inválido.");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).sort().join(",") !== "sourceName,tenantId" || typeof input.tenantId !== "string"
      || input.tenantId !== config.tenantId || !tenantPattern.test(input.tenantId) || typeof input.sourceName !== "string"
      || !Object.hasOwn(config.entries, input.sourceName)) throw new LocalDriveError(403, "Fonte Google Drive não autorizada.");
  return { tenantId: input.tenantId, sourceName: input.sourceName };
}

export function matchingSavedDriveDraft(input: { tenantId: string; sourceName: string },
  config: LocalDriveConfig, drafts: ConfigDraft[]): ConfigDraft | null {
  const entry = config.entries[input.sourceName];
  if (!entry || input.tenantId !== config.tenantId) return null;
  const matches = drafts.filter((draft) => draft.tenantId === input.tenantId && draft.kind === "source"
    && draft.name === input.sourceName && draft.config.type === "google_drive"
    && Object.keys(draft.config).every((key) => allowedDraftKeys.has(key))
    && draft.config.connectionRef === entry.connectionRef && draft.config.objectRef === entry.objectRef
    && draft.config.googleFileRef === entry.googleFileRef
    && (draft.config.authKind === undefined || draft.config.authKind === "service_account")
    && draft.config.fileRef === undefined && draft.config.queryRef === undefined);
  return matches.length === 1 ? matches[0] : null;
}

export function validateLocalDriveResult(value: unknown, input: { tenantId: string; sourceName: string }, now = Date.now()): SourceObservation {
  let observation: SourceObservation;
  try { observation = normalizeSourceObservation(value); }
  catch { throw new LocalDriveError(502, "Cabeçalho do Drive inválido."); }
  if (observation.tenantId !== input.tenantId || observation.sourceName !== input.sourceName
      || observation.sourceType !== "google_drive" || observation.evidence !== "drive_header"
      || observation.complete || !observation.fields.length || observation.fields.length > 50
      || now - Date.parse(observation.capturedAt) < -300_000 || now - Date.parse(observation.capturedAt) > 60_000)
    throw new LocalDriveError(502, "Cabeçalho do Drive inválido.");
  return observation;
}

export async function readLocalDriveHeader(config: LocalDriveConfig, input: { tenantId: string; sourceName: string }): Promise<SourceObservation> {
  if (!Object.hasOwn(config.entries, input.sourceName)) throw new LocalDriveError(403, "Fonte não autorizada.");
  const { output, code } = await new Promise<{ output: string; code: number | null }>((resolveOutput, reject) => {
    const childEnv: NodeJS.ProcessEnv = { NODE_ENV: "development", PATH: process.env.PATH, Path: process.env.Path,
      SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: process.env.TEMP,
      TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA,
      LOCALAPPDATA: process.env.LOCALAPPDATA, PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1",
      PYTHONIOENCODING: "utf-8", PIPELINE_LOCAL_DRIVE_HEADER_ALLOWLIST: config.allowlist };
    const child = spawn(config.python, [config.worker, "--root", config.root, "--tenant", input.tenantId,
      "--source", input.sourceName, "--connect"], { cwd: process.cwd(), env: childEnv,
      windowsHide: true, shell: false, stdio: ["ignore", "pipe", "ignore"] });
    let output = "", settled = false;
    const finish = (code: number | null, error?: Error) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolveOutput({ output, code });
    };
    const timer = setTimeout(() => { child.kill(); finish(null, new LocalDriveError(502, "Leitura do Drive excedeu o tempo.")); }, 25_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { output += chunk; if (Buffer.byteLength(output, "utf8") > 16_384) { child.kill(); finish(null, new LocalDriveError(502, "Resposta do Drive excedeu o limite.")); } });
    child.on("error", () => finish(null, new LocalDriveError(503, "Leitor Google Drive indisponível.")));
    child.on("close", (code) => finish(code));
  });
  let value: unknown;
  try { value = JSON.parse(output); } catch { throw new LocalDriveError(502, "Resposta do Drive inválida."); }
  if (code !== 0) {
    const errorCode = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>).errorCode : null;
    if (errorCode === "DRIVE_BINARY_HEADER_UNAVAILABLE") throw new LocalDriveError(422, "O arquivo não é uma planilha Google nativa.", errorCode);
    throw new LocalDriveError(422, "Cabeçalho do Drive indisponível.");
  }
  return validateLocalDriveResult(value, input);
}
