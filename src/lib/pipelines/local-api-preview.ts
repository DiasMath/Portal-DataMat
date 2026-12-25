import { isAbsolute, join, resolve } from "node:path";
import { existsSync } from "node:fs";

export type LocalPreviewMode = "probe" | "preview";
export type LocalPreviewInput = { tenantId: string; jobName: string; mode: LocalPreviewMode; rows: number };
export type ParentCoverage = { parentsObserved: number; parentsQueried: number; childRequests: number; childrenObserved: number; partial: true };
export type LocalPreviewConfig = { root: string; python: string; worker: string; allowedJobs: string[] };
export type LocalPreviewResult = {
  status: "ok"; mode: LocalPreviewMode; jobName: string; sourceType: "api";
  columns: { name: string; dtype: string }[];
  rows: Record<string, string | number | boolean | null>[];
  rowCount: number; truncated: boolean;
  requestsUsed: number;
  timingsMs: { total: number; extraction?: number; mapping?: number };
  sourcePrevalidation?: { state: "observed" | "unverified"; sourceFields: string[]; missingSource: string[]; nullableTargets: string[] };
  coverage?: ParentCoverage;
};

export class LocalPreviewError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const tenantPattern = /^[A-Za-z0-9_-]{1,64}$/;
const jobPattern = /^[\p{L}\p{N} _.-]{1,120}$/u;
const activeTenants = new Set<string>();

export function acquireLocalPreview(tenantId: string): () => void {
  if (activeTenants.has(tenantId)) throw new LocalPreviewError(409, "Já existe uma prévia em andamento para este cliente.");
  activeTenants.add(tenantId);
  return () => { activeTenants.delete(tenantId); };
}

function allowedTenants(env: NodeJS.ProcessEnv): string[] {
  return (env.PIPELINE_LOCAL_PREVIEW_TENANTS ?? "").split(",").map((item) => item.trim()).filter((item) => tenantPattern.test(item));
}

function allowedJobs(tenantId: string, env: NodeJS.ProcessEnv): string[] {
  try {
    const raw: unknown = JSON.parse(env.PIPELINE_LOCAL_PREVIEW_ALLOWED_JOBS ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    const items = (raw as Record<string, unknown>)[tenantId];
    if (!Array.isArray(items) || items.length > 100) return [];
    return [...new Set(items.filter((item): item is string => typeof item === "string" && jobPattern.test(item)))];
  } catch { return []; }
}

export function localPreviewConfig(tenantId: string, env: NodeJS.ProcessEnv = process.env): LocalPreviewConfig | null {
  if (env.NODE_ENV !== "development" || env.PIPELINE_LOCAL_PREVIEW_ENABLED !== "yes" || !allowedTenants(env).includes(tenantId)) return null;
  const root = env.PIPELINE_LOCAL_PREVIEW_ROOT;
  if (!root || !isAbsolute(root)) return null;
  const canonical = resolve(root);
  const python = process.platform === "win32" ? join(canonical, ".venv", "Scripts", "python.exe") : join(canonical, ".venv", "bin", "python");
  const worker = join(process.cwd(), "tools", "pipelines-agent", "local_api_preview.py");
  if (!existsSync(join(canonical, "core", "datamat.py")) || !existsSync(python) || !existsSync(worker)) return null;
  const jobs = allowedJobs(tenantId, env);
  const hosts = (env.PIPELINE_PREVIEW_ALLOWED_HOSTS ?? "").split(",").map((item) => item.trim());
  if (!jobs.length || !hosts.length || hosts.some((host) => !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(host))) return null;
  return { root: canonical, python, worker, allowedJobs: jobs };
}

export function normalizeLocalPreviewInput(value: unknown, config: LocalPreviewConfig): LocalPreviewInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LocalPreviewError(400, "Prévia inválida.");
  const item = value as Record<string, unknown>;
  if (Object.keys(item).length !== 4 || Object.keys(item).some((key) => !["tenantId", "jobName", "mode", "rows"].includes(key))) throw new LocalPreviewError(400, "Campos de prévia inválidos.");
  if (typeof item.tenantId !== "string" || !tenantPattern.test(item.tenantId)) throw new LocalPreviewError(400, "Cliente inválido.");
  if (typeof item.jobName !== "string" || !config.allowedJobs.includes(item.jobName)) throw new LocalPreviewError(403, "Job não autorizado para prévia local.");
  if (item.mode !== "probe" && item.mode !== "preview") throw new LocalPreviewError(400, "Modo inválido.");
  if (!Number.isSafeInteger(item.rows) || (item.rows as number) < 1 || (item.rows as number) > 20) throw new LocalPreviewError(400, "Limite de linhas deve estar entre 1 e 20.");
  return { tenantId: item.tenantId, jobName: item.jobName, mode: item.mode, rows: item.rows as number };
}

export function parseLocalPreviewTenant(value: string | null): string {
  if (!value || !tenantPattern.test(value)) throw new LocalPreviewError(400, "Cliente inválido.");
  return value;
}

function plainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

export function validateLocalPreviewResult(value: unknown, input: LocalPreviewInput, requestBudget = 25): LocalPreviewResult {
  const invalid = () => new LocalPreviewError(502, "Resposta inválida do agente de prévia.");
  if (!Number.isSafeInteger(requestBudget) || requestBudget < 1 || requestBudget > 25) throw invalid();
  if (!plainRecord(value) || Object.keys(value).some((key) => !["columns", "jobName", "mode", "rowCount", "rows", "sourceType", "status", "timingsMs", "truncated", "sourcePrevalidation", "coverage", "requestsUsed"].includes(key))
      || ["columns", "jobName", "mode", "rowCount", "rows", "sourceType", "status", "timingsMs", "truncated", "requestsUsed"].some((key) => !Object.hasOwn(value, key))) throw invalid();
  if (value.status !== "ok" || value.mode !== input.mode || value.jobName !== input.jobName || value.sourceType !== "api" || typeof value.truncated !== "boolean") throw invalid();
  if (typeof value.requestsUsed !== "number" || !Number.isSafeInteger(value.requestsUsed)
      || value.requestsUsed < 1 || value.requestsUsed > requestBudget) throw invalid();
  if (!Array.isArray(value.columns) || value.columns.length > 50 || !Array.isArray(value.rows) || value.rows.length > input.rows) throw invalid();
  if (!Number.isSafeInteger(value.rowCount) || value.rowCount !== value.rows.length) throw invalid();
  const names = new Set<string>();
  for (const column of value.columns) {
    if (!plainRecord(column) || Object.keys(column).sort().join(",") !== "dtype,name" || typeof column.name !== "string" || !column.name || column.name.length > 120 || typeof column.dtype !== "string" || !column.dtype || column.dtype.length > 80 || names.has(column.name)) throw invalid();
    names.add(column.name);
  }
  if (input.mode === "probe" && (value.columns.length || value.rows.length || value.truncated)) throw invalid();
  if (input.mode === "probe" && value.sourcePrevalidation !== undefined) throw invalid();
  if (value.coverage !== undefined) {
    const coverage = value.coverage;
    if (input.mode !== "preview" || value.truncated !== true || !plainRecord(coverage)
        || Object.keys(coverage).sort().join(",") !== "childRequests,childrenObserved,parentsObserved,parentsQueried,partial"
        || coverage.partial !== true || ![coverage.parentsObserved, coverage.parentsQueried, coverage.childRequests, coverage.childrenObserved]
          .every((count) => Number.isSafeInteger(count) && (count as number) >= 0 && (count as number) <= 100_000)
        || (coverage.parentsQueried as number) > Math.min(input.rows, coverage.parentsObserved as number)
        || (coverage.childRequests as number) > (coverage.parentsQueried as number)
        || value.rowCount > (coverage.childrenObserved as number)) throw invalid();
  }
  if (value.sourcePrevalidation !== undefined) {
    const observed = value.sourcePrevalidation;
    if (!plainRecord(observed) || Object.keys(observed).sort().join(",") !== "missingSource,nullableTargets,sourceFields,state"
        || observed.state !== "observed" && observed.state !== "unverified"
        || !Array.isArray(observed.sourceFields) || observed.sourceFields.length > 100
        || !Array.isArray(observed.missingSource) || observed.missingSource.length > 50
        || !Array.isArray(observed.nullableTargets) || observed.nullableTargets.length !== observed.missingSource.length) throw invalid();
    for (const field of [...observed.sourceFields, ...observed.missingSource, ...observed.nullableTargets]) {
      if (typeof field !== "string" || !/^[A-Za-z_][A-Za-z0-9_.-]{0,79}$/.test(field)) throw invalid();
    }
    const sourceFields = observed.sourceFields as string[];
    if ((observed.missingSource as string[]).some((field) => sourceFields.includes(field))) throw invalid();
  }
  for (const row of value.rows) {
    if (!plainRecord(row) || Object.keys(row).length !== names.size || Object.keys(row).some((key) => !names.has(key))) throw invalid();
    for (const cell of Object.values(row)) {
      if (cell === null || typeof cell === "boolean") continue;
      if (typeof cell === "string" && cell.length <= 4096) continue;
      if (typeof cell === "number" && Number.isFinite(cell)) continue;
      throw invalid();
    }
  }
  if (!plainRecord(value.timingsMs) || Object.keys(value.timingsMs).some((key) => !["total", "extraction", "mapping"].includes(key)) || !Object.hasOwn(value.timingsMs, "total")) throw invalid();
  for (const timing of Object.values(value.timingsMs)) if (typeof timing !== "number" || !Number.isFinite(timing) || timing < 0 || timing > 60_000) throw invalid();
  if (JSON.stringify(value).length > 300_000) throw invalid();
  return value as LocalPreviewResult;
}
