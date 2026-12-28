import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { LocalPreviewError, validateLocalPreviewResult, type LocalPreviewMode, type LocalPreviewResult } from "./local-api-preview";

export type DraftApiConfig = {
  jobName: string; baseUrl: string; endpointPath: string; authKind: "none" | "oauth2_generic" | "api_key";
  paging?: { mode: "none" | "page"; pageParam?: string; sizeParam?: string; size?: number; startPage?: number };
  dataPath?: string; params?: Record<string, string | number | boolean>;
  fields?: Array<{ source: string; target: string }>;
  keyCols?: string[]; recordPath?: string; metaCols?: string[];
};
export type DraftPreviewInput = { tenantId: string; mode: LocalPreviewMode; rows: number; config: DraftApiConfig };
export type DraftPreviewConfig = { root: string; python: string; worker: string };
export type DraftPreviewResult = LocalPreviewResult & { sourcePrevalidation?: { state: "observed" | "unverified"; sourceFields: string[]; missingSource: string[]; nullableTargets: string[] } };

const tenantPattern = /^[A-Za-z0-9_-]{1,64}$/;
const jobPattern = /^[\p{L}\p{N} _.-]{1,100}$/u;
const fieldPattern = /^[A-Za-z_][A-Za-z0-9_.-]{0,79}$/;
const endpointPattern = /^[A-Za-z0-9_./~-]{1,200}$/;
const sensitive = /password|passwd|senha|secret|token|auth|credential|api.?key|private/i;
const secretValue = /(?:Bearer\s+\S+|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,})/i;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new LocalPreviewError(400, "Configuração inválida.");
  return value as Record<string, unknown>;
}
function only(value: Record<string, unknown>, keys: readonly string[]) {
  if (Object.keys(value).some((key) => !keys.includes(key))) throw new LocalPreviewError(400, "Campo não permitido na prévia.");
}
function field(value: unknown): string {
  if (typeof value !== "string" || !fieldPattern.test(value)) throw new LocalPreviewError(400, "Campo inválido na prévia.");
  return value;
}
function path(value: unknown): string {
  if (typeof value !== "string" || !endpointPattern.test(value) || value.startsWith("/") || value.split("/").some((part) => part === "." || part === "..")) throw new LocalPreviewError(400, "Caminho da API inválido.");
  return value;
}
function hosts(env: NodeJS.ProcessEnv): string[] {
  const values = (env.PIPELINE_PREVIEW_ALLOWED_HOSTS ?? "").split(",").map((item) => item.trim().toLowerCase());
  return values.length > 0 && values.every((host) => /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(host)) ? values : [];
}

export function localDraftPreviewConfig(tenantId: string, env: NodeJS.ProcessEnv = process.env): DraftPreviewConfig | null {
  if (!tenantPattern.test(tenantId) || env.NODE_ENV !== "development" || env.PIPELINE_LOCAL_PREVIEW_ENABLED !== "yes") return null;
  if (!(env.PIPELINE_LOCAL_PREVIEW_TENANTS ?? "").split(",").map((item) => item.trim()).includes(tenantId) || !hosts(env).length) return null;
  const root = env.PIPELINE_LOCAL_PREVIEW_ROOT;
  if (!root || !isAbsolute(root)) return null;
  const canonical = resolve(root);
  const python = process.platform === "win32" ? join(canonical, ".venv", "Scripts", "python.exe") : join(canonical, ".venv", "bin", "python");
  const worker = join(process.cwd(), "tools", "pipelines-agent", "local_api_preview.py");
  if (!existsSync(join(canonical, "core", "datamat.py")) || !existsSync(python) || !existsSync(worker)) return null;
  return { root: canonical, python, worker };
}

export function normalizeDraftPreviewInput(value: unknown, env: NodeJS.ProcessEnv = process.env): DraftPreviewInput {
  const input = record(value);
  only(input, ["tenantId", "mode", "rows", "config"]);
  if (Object.keys(input).length !== 4 || typeof input.tenantId !== "string" || !tenantPattern.test(input.tenantId)) throw new LocalPreviewError(400, "Cliente inválido.");
  if (input.mode !== "probe" && input.mode !== "preview") throw new LocalPreviewError(400, "Modo inválido.");
  if (!Number.isSafeInteger(input.rows) || (input.rows as number) < 1 || (input.rows as number) > 20) throw new LocalPreviewError(400, "Limite de linhas inválido.");
  const config = record(input.config);
  only(config, ["jobName", "baseUrl", "endpointPath", "authKind", "paging", "dataPath", "params", "fields", "keyCols", "recordPath", "metaCols"]);
  if (typeof config.jobName !== "string" || !jobPattern.test(config.jobName) || typeof config.baseUrl !== "string" || config.baseUrl.length > 300) throw new LocalPreviewError(400, "Identificação da API inválida.");
  let url: URL;
  try { url = new URL(config.baseUrl); } catch { throw new LocalPreviewError(400, "URL base inválida."); }
  if (url.protocol !== "https:" || !hosts(env).includes(url.hostname.toLowerCase()) || url.username || url.password || url.search || url.hash || url.port && url.port !== "443" ||
      config.baseUrl.includes("%") || config.baseUrl.includes("\\") ||
      !/^\/[A-Za-z0-9_./~-]*$/.test(url.pathname) || url.pathname.split("/").some((part) => part === "." || part === "..")) throw new LocalPreviewError(403, "Origem da API não autorizada.");
  const endpointPath = path(config.endpointPath);
  if (config.authKind !== "none" && config.authKind !== "oauth2_generic" && config.authKind !== "api_key") throw new LocalPreviewError(400, "Autenticação não suportada nesta prévia.");
  const out: DraftApiConfig = { jobName: config.jobName, baseUrl: config.baseUrl, endpointPath, authKind: config.authKind };
  if (config.paging !== undefined) {
    const paging = record(config.paging); only(paging, ["mode", "pageParam", "sizeParam", "size", "startPage"]);
    if (paging.mode !== "none" && paging.mode !== "page") throw new LocalPreviewError(400, "Paginação inválida.");
    if (paging.mode === "page") {
      if (!field(paging.pageParam) || !field(paging.sizeParam) || !Number.isSafeInteger(paging.size) || (paging.size as number) < 1 || (paging.size as number) > 100 ||
          paging.startPage !== undefined && (!Number.isSafeInteger(paging.startPage) || (paging.startPage as number) < 0 || (paging.startPage as number) > 1000)) throw new LocalPreviewError(400, "Paginação inválida.");
      out.paging = { mode: "page", pageParam: paging.pageParam as string, sizeParam: paging.sizeParam as string,
        size: paging.size as number, ...(paging.startPage === undefined ? {} : { startPage: paging.startPage as number }) };
    } else if (Object.keys(paging).length !== 1) throw new LocalPreviewError(400, "Paginação inválida.");
    else out.paging = { mode: "none" };
  }
  if (config.dataPath !== undefined) out.dataPath = field(config.dataPath);
  if (config.recordPath !== undefined) out.recordPath = field(config.recordPath);
  if (config.params !== undefined) {
    const params = record(config.params);
    if (Object.keys(params).length > 20) throw new LocalPreviewError(400, "Parâmetros demais.");
    const validated: Record<string, string | number | boolean> = {};
    for (const [key, item] of Object.entries(params)) {
      field(key);
      if (sensitive.test(key) || !(["string", "number", "boolean"].includes(typeof item)) ||
          typeof item === "string" && (item.length > 100 || secretValue.test(item)) ||
          typeof item === "number" && !Number.isFinite(item)) throw new LocalPreviewError(400, "Parâmetro inválido ou sensível.");
      validated[key] = item as string | number | boolean;
    }
    out.params = validated;
  }
  if (config.fields !== undefined) {
    if (!Array.isArray(config.fields) || config.fields.length > 50) throw new LocalPreviewError(400, "Campos do mapping inválidos.");
    const sources = new Set<string>(), targets = new Set<string>();
    out.fields = config.fields.map((entry) => {
      const pair = record(entry); only(pair, ["source", "target"]);
      if (Object.keys(pair).length !== 2) throw new LocalPreviewError(400, "Campo do mapping inválido.");
      const source = field(pair.source), target = field(pair.target);
      if (sources.has(source) || targets.has(target)) throw new LocalPreviewError(400, "Campo repetido no mapping.");
      sources.add(source); targets.add(target);
      return { source, target };
    });
  }
  if (input.mode === "preview" && !out.fields?.length) throw new LocalPreviewError(400, "Informe ao menos um campo do mapping.");
  if (config.keyCols !== undefined) {
    if (!Array.isArray(config.keyCols) || config.keyCols.length > 10) throw new LocalPreviewError(400, "Chaves do mapping inválidas.");
    out.keyCols = config.keyCols.map(field);
    if (out.keyCols.some((key) => !out.fields?.some((item) => item.target === key))) throw new LocalPreviewError(400, "Chave fora do mapping.");
  }
  if (config.metaCols !== undefined) {
    if (!Array.isArray(config.metaCols) || config.metaCols.length > 20) throw new LocalPreviewError(400, "Metadados inválidos.");
    out.metaCols = config.metaCols.map(field);
  }
  return { tenantId: input.tenantId, mode: input.mode, rows: input.rows as number, config: out };
}

export function validateDraftPreviewResult(value: unknown, input: DraftPreviewInput): DraftPreviewResult {
  const row = record(value);
  const { sourcePrevalidation, ...base } = row;
  const checked = validateLocalPreviewResult(base, { tenantId: input.tenantId, jobName: input.config.jobName, rows: input.rows, mode: input.mode });
  if (input.mode === "probe") {
    if (sourcePrevalidation !== undefined) throw new LocalPreviewError(502, "Resposta inválida do agente de prévia.");
    return checked;
  }
  const observation = record(sourcePrevalidation);
  only(observation, ["state", "sourceFields", "missingSource", "nullableTargets"]);
  if (Object.keys(observation).length !== 4 || observation.state !== "observed" && observation.state !== "unverified" ||
      !Array.isArray(observation.sourceFields) || observation.sourceFields.length > 100 ||
      !Array.isArray(observation.missingSource) || observation.missingSource.length > 50 ||
      !Array.isArray(observation.nullableTargets) || observation.nullableTargets.length !== observation.missingSource.length) throw new LocalPreviewError(502, "Resposta inválida do agente de prévia.");
  const sourceFields = observation.sourceFields.map(field), missingSource = observation.missingSource.map(field), nullableTargets = observation.nullableTargets.map(field);
  if (missingSource.some((name) => sourceFields.includes(name))) throw new LocalPreviewError(502, "Resposta inválida do agente de prévia.");
  return { ...checked, sourcePrevalidation: { state: observation.state, sourceFields, missingSource, nullableTargets } };
}
