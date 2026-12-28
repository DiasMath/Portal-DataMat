import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FlowDraft } from "./flow-draft.ts";
import { LocalPreviewError, acquireLocalPreview, type LocalPreviewConfig, type ParentCoverage, validateLocalPreviewResult } from "./local-api-preview.ts";
import { localRefreshEnabled, requestLocalOAuthRefresh } from "./local-oauth-refresh.ts";

export type ExtractTarget = { type: "job"; jobName: string } | { type: "flow"; flowId: string };
export type ExtractInput = { tenantId: string; target: ExtractTarget; operation: "preflight" | "run"; rows: number };
export type ExtractEvent = { seq: number; at: string; type: "started" | "job_started" | "job_finished" | "job_failed" | "finished" | "cancelled" | "unknown"; jobName?: string; rowCount?: number; requestsUsed?: number; timingsMs?: { total: number; extraction?: number; mapping?: number }; sourcePrevalidation?: { state: "observed" | "unverified"; sourceFields: string[]; missingSource: string[]; nullableTargets: string[] }; coverage?: ParentCoverage; errorCode?: string };
export type ExtractRecord = { id: string; tenantId: string; target: ExtractTarget; operation: ExtractInput["operation"]; rows: number; state: "running" | "succeeded" | "partial" | "failed" | "cancelled" | "unknown"; createdAt: string; finishedAt: string | null; plannedJobs: string[]; skippedSteps: string[]; events: ExtractEvent[] };

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const TERMINAL = new Set<ExtractRecord["state"]>(["succeeded", "partial", "failed", "cancelled", "unknown"]);
const MAX_JOBS = 30;
const MAX_JOB_REQUESTS = 25;
const MAX_FLOW_REQUESTS = 75;
const MAX_EVENTS = 96;
const MAX_RUNS = 50;
const stateDir = join(process.cwd(), ".local-pipeline-extract");
const stateFile = join(stateDir, "runs.json");
type Store = { runs: Map<string, ExtractRecord>; active: Map<string, { child: ChildProcess | null; cancelled: boolean }> };
const globalStore = globalThis as typeof globalThis & { __pipelineLocalExtract?: Store };

export function normalizeExtractState(run: Pick<ExtractRecord, "state" | "target" | "skippedSteps">): ExtractRecord["state"] {
  return run.state === "succeeded" && run.target?.type === "flow" && Array.isArray(run.skippedSteps) && run.skippedSteps.length > 0 ? "partial" : run.state;
}

function restore(): Store {
  const runs = new Map<string, ExtractRecord>();
  if (existsSync(stateFile)) {
    try {
      const values: unknown = JSON.parse(readFileSync(stateFile, "utf8"));
      if (Array.isArray(values)) for (const value of values.slice(-MAX_RUNS)) {
        if (!value || typeof value !== "object") continue;
        const item = value as ExtractRecord;
        if (typeof item.id !== "string" || !ID.test(item.id) || typeof item.tenantId !== "string" || !ID.test(item.tenantId) || !Array.isArray(item.events)) continue;
        // Journals written before the plan was recorded still display their events.
        if (!Array.isArray(item.plannedJobs) || item.plannedJobs.length > MAX_JOBS || !item.plannedJobs.every((job) => typeof job === "string" && job.length <= 160)) item.plannedJobs = [];
        item.state = normalizeExtractState(item);
        if (item.state === "running") {
          item.state = "unknown";
          item.finishedAt = new Date().toISOString();
          item.events.push({ seq: item.events.length + 1, at: item.finishedAt, type: "unknown", errorCode: "SERVER_RESTARTED" });
        }
        runs.set(item.id, item);
      }
    } catch { /* Corrupted local journal must not authorize or restart a run. */ }
  }
  return { runs, active: new Map() };
}
const store = globalStore.__pipelineLocalExtract ?? (globalStore.__pipelineLocalExtract = restore());

function persist() {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const values = [...store.runs.values()].slice(-MAX_RUNS);
  const temp = join(stateDir, `runs-${process.pid}-${randomUUID()}.tmp`);
  writeFileSync(temp, JSON.stringify(values), { encoding: "utf8", mode: 0o600, flag: "wx" });
  renameSync(temp, stateFile);
}
function event(run: ExtractRecord, value: Omit<ExtractEvent, "seq" | "at">) {
  run.events.push({ seq: (run.events.at(-1)?.seq ?? 0) + 1, at: new Date().toISOString(), ...value });
  if (run.events.length > MAX_EVENTS) run.events.splice(0, run.events.length - MAX_EVENTS);
  persist();
}
function end(run: ExtractRecord, state: ExtractRecord["state"], value: Omit<ExtractEvent, "seq" | "at">) {
  run.state = state;
  run.finishedAt = new Date().toISOString();
  event(run, value);
}

export function normalizeExtractInput(value: unknown, config: LocalPreviewConfig): ExtractInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LocalPreviewError(400, "Pedido inválido.");
  const item = value as Record<string, unknown>;
  if (Object.keys(item).sort().join(",") !== "operation,rows,target,tenantId" || typeof item.tenantId !== "string" || !ID.test(item.tenantId)) throw new LocalPreviewError(400, "Pedido inválido.");
  if (item.operation !== "run" && item.operation !== "preflight") throw new LocalPreviewError(400, "Operação inválida.");
  if (!Number.isSafeInteger(item.rows) || (item.rows as number) < 1 || (item.rows as number) > 20) throw new LocalPreviewError(400, "Limite de linhas inválido.");
  if (!item.target || typeof item.target !== "object" || Array.isArray(item.target)) throw new LocalPreviewError(400, "Alvo inválido.");
  const target = item.target as Record<string, unknown>;
  if (target.type === "job" && Object.keys(target).sort().join(",") === "jobName,type" && typeof target.jobName === "string" && config.allowedJobs.includes(target.jobName)) {
    return { tenantId: item.tenantId, target: { type: "job", jobName: target.jobName }, operation: item.operation, rows: item.rows as number };
  }
  if (target.type === "flow" && Object.keys(target).sort().join(",") === "flowId,type" && typeof target.flowId === "string" && ID.test(target.flowId)) {
    return { tenantId: item.tenantId, target: { type: "flow", flowId: target.flowId }, operation: item.operation, rows: item.rows as number };
  }
  throw new LocalPreviewError(400, "Alvo não permitido.");
}

export function planExtractJobs(input: ExtractInput, config: LocalPreviewConfig, flow?: FlowDraft): { jobs: string[]; skippedSteps: string[] } {
  if (input.target.type === "job") return { jobs: [input.target.jobName], skippedSteps: [] };
  if (!flow || flow.tenantId !== input.tenantId || flow.id !== input.target.flowId) throw new LocalPreviewError(404, "Flow não encontrado.");
  const nodes = new Map(flow.nodes.map((node) => [node.id, node]));
  const jobs = flow.nodes.filter((node) => node.kind === "job");
  if (!jobs.length || jobs.length > MAX_JOBS) throw new LocalPreviewError(422, "O flow precisa ter entre 1 e 30 jobs para leitura local.");
  const refs: string[] = [];
  const skippedJobs: string[] = [];
  const labelCounts = new Map<string, number>();
  for (const job of jobs) labelCounts.set(job.label, (labelCounts.get(job.label) ?? 0) + 1);
  for (const job of jobs) {
    const parents = flow.edges.filter((edge) => edge.target === job.id).map((edge) => nodes.get(edge.source));
    const eligibleSource = parents.length === 1 && parents[0]?.kind === "source" && parents[0].config.type === "api";
    const jobRef = job.config.jobRef || (labelCounts.get(job.label) === 1 && config.allowedJobs.includes(job.label) ? job.label : "");
    if (!eligibleSource || !jobRef || !config.allowedJobs.includes(jobRef) || ["procedure_only", "export_excel"].includes(job.config.mode)) {
      skippedJobs.push(`job: ${job.label} (leitura local indisponível)`);
      continue;
    }
    if (refs.includes(jobRef)) throw new LocalPreviewError(422, "Job local repetido no flow.");
    refs.push(jobRef);
  }
  if (!refs.length) throw new LocalPreviewError(422, "Nenhum job API autorizado para leitura local neste flow.");
  return { jobs: refs, skippedSteps: [...skippedJobs, ...flow.nodes.filter((node) => !["schedule", "source", "job"].includes(node.kind)).map((node) => `${node.kind}: ${node.label}`)] };
}

export async function inspectExtractPlan(input: ExtractInput, config: LocalPreviewConfig, plan: { jobs: string[] }): Promise<void> {
  const inspector = join(process.cwd(), "tools", "pipelines-agent", "local_extract_inspect.py");
  if (!existsSync(inspector)) throw new LocalPreviewError(503, "Inspeção local indisponível.");
  const result = await new Promise<string>((resolve, reject) => {
    const childEnv: NodeJS.ProcessEnv = { NODE_ENV: "development", PATH: process.env.PATH, Path: process.env.Path, SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT, PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1", PYTHONIOENCODING: "utf-8" };
    const child = spawn(config.python, [inspector, "--root", config.root, "--tenant", input.tenantId], {
      cwd: process.cwd(), windowsHide: true, shell: false,
      env: childEnv,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let stdout = "";
    const timer = setTimeout(() => { child.kill(); reject(new LocalPreviewError(503, "Inspeção local excedeu o tempo.")); }, 10_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; if (stdout.length > 16_384) { child.kill(); reject(new LocalPreviewError(503, "Resposta da inspeção muito grande.")); } });
    child.on("error", () => { clearTimeout(timer); reject(new LocalPreviewError(503, "Inspeção local indisponível.")); });
    child.on("close", (code) => { clearTimeout(timer); if (code === 0) resolve(stdout); else reject(new LocalPreviewError(503, "Inspeção local falhou.")); });
    child.stdin.end(JSON.stringify(plan.jobs));
  });
  let output: unknown;
  try { output = JSON.parse(result); } catch { throw new LocalPreviewError(503, "Resposta de inspeção inválida."); }
  if (!output || typeof output !== "object" || Array.isArray(output)) throw new LocalPreviewError(503, "Resposta de inspeção inválida.");
  const item = output as Record<string, unknown>;
  if (item.status === "ok" && Array.isArray(item.unsupported) && item.unsupported.length === 0) return;
  if (item.status === "unsupported" && Array.isArray(item.unsupported) && item.unsupported.length > 0) {
    const names = item.unsupported.slice(0, 5).map((value) => value && typeof value === "object" ? String((value as Record<string, unknown>).jobName ?? "") : "").filter(Boolean);
    throw new LocalPreviewError(422, `Jobs não suportados pela leitura API local: ${names.join(", ")}.`);
  }
  throw new LocalPreviewError(503, "Inspeção local indisponível.");
}

function runWorker(config: LocalPreviewConfig, input: ExtractInput, jobName: string, requestBudget: number, cancelled: () => boolean, setChild: (child: ChildProcess | null) => void): Promise<{ ok: true; rowCount: number; requestsUsed: number; timingsMs: ExtractEvent["timingsMs"]; sourcePrevalidation?: ExtractEvent["sourcePrevalidation"]; coverage?: ParentCoverage } | { ok: false; errorCode: string }> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: "development", PATH: process.env.PATH, Path: process.env.Path,
      SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT,
      TEMP: process.env.TEMP, TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE,
      APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
      PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1",
      PYTHONIOENCODING: "utf-8",
      PIPELINE_PREVIEW_ALLOWED_HOSTS: process.env.PIPELINE_PREVIEW_ALLOWED_HOSTS,
    };
    const child = spawn(config.python, [config.worker, "--root", config.root, "--tenant", input.tenantId, "--job", jobName, "--rows", String(input.rows), "--mode", input.operation === "preflight" ? "probe" : "preview", "--request-budget", String(requestBudget)], { cwd: process.cwd(), env, windowsHide: true, shell: false, stdio: ["ignore", "pipe", "ignore"] });
    setChild(child);
    let stdout = "";
    let settled = false;
    const finish = (result: { ok: true; rowCount: number; requestsUsed: number; timingsMs: ExtractEvent["timingsMs"]; sourcePrevalidation?: ExtractEvent["sourcePrevalidation"]; coverage?: ParentCoverage } | { ok: false; errorCode: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      setChild(null);
      resolve(result);
    };
    const timer = setTimeout(() => { child.kill(); finish({ ok: false, errorCode: "WORKER_TIMEOUT" }); }, 60_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; if (stdout.length > 512 * 1024) { child.kill(); finish({ ok: false, errorCode: "WORKER_OUTPUT_LIMIT" }); } });
    child.on("error", () => finish({ ok: false, errorCode: "WORKER_UNAVAILABLE" }));
    child.on("close", (code) => {
      if (cancelled()) return finish({ ok: false, errorCode: "CANCELLED" });
      if (code !== 0) return finish({ ok: false, errorCode: "WORKER_FAILED" });
      try {
        const output = JSON.parse(stdout) as Record<string, unknown>;
        if (output.status === "error" && typeof output.errorCode === "string" && /^[A-Z_]{1,50}$/.test(output.errorCode)) return finish({ ok: false, errorCode: output.errorCode });
        const valid = validateLocalPreviewResult(output, { tenantId: input.tenantId, jobName, rows: input.rows, mode: input.operation === "preflight" ? "probe" : "preview" }, requestBudget);
        return finish({ ok: true, rowCount: valid.rowCount, requestsUsed: valid.requestsUsed, timingsMs: valid.timingsMs, sourcePrevalidation: valid.sourcePrevalidation, coverage: valid.coverage });
      } catch { return finish({ ok: false, errorCode: "INVALID_WORKER_RESPONSE" }); }
    });
  });
}

export function startExtract(input: ExtractInput, config: LocalPreviewConfig, plan: { jobs: string[]; skippedSteps: string[] }, options: {
  refreshEnabled?: () => boolean;
  refreshOAuth?: typeof requestLocalOAuthRefresh;
} = {}): ExtractRecord {
  if ([...store.runs.values()].some((run) => run.tenantId === input.tenantId && run.state === "running")) throw new LocalPreviewError(409, "Já existe uma leitura em andamento para este cliente.");
  const release = acquireLocalPreview(input.tenantId);
  const run: ExtractRecord = { id: randomUUID(), tenantId: input.tenantId, target: input.target, operation: input.operation, rows: input.rows, state: "running", createdAt: new Date().toISOString(), finishedAt: null, plannedJobs: [...plan.jobs], skippedSteps: plan.skippedSteps, events: [] };
  store.runs.set(run.id, run);
  while (store.runs.size > MAX_RUNS) store.runs.delete(store.runs.keys().next().value!);
  const active = { child: null as ChildProcess | null, cancelled: false };
  store.active.set(run.id, active);
  try { event(run, { type: "started" }); }
  catch (error) { store.active.delete(run.id); store.runs.delete(run.id); release(); throw error; }
  void (async () => {
    try {
      let remainingRequests = input.target.type === "flow" ? MAX_FLOW_REQUESTS : MAX_JOB_REQUESTS;
      for (const jobName of plan.jobs) {
        if (active.cancelled) break;
        if (remainingRequests <= 0) { end(run, "failed", { type: "finished", errorCode: "BUDGET_EXCEEDED" }); return; }
        event(run, { type: "job_started", jobName });
        const result = await runWorker(config, input, jobName, Math.min(MAX_JOB_REQUESTS, remainingRequests), () => active.cancelled, (child) => { active.child = child; });
        if (active.cancelled) break;
        if (!result.ok) {
          let errorCode = result.errorCode;
          if (errorCode === "AUTH_EXPIRED" && (options.refreshEnabled ?? localRefreshEnabled)()) {
            errorCode = await (options.refreshOAuth ?? requestLocalOAuthRefresh)({
              python: config.python, root: config.root, tenantId: input.tenantId,
              jobName, worker: join(process.cwd(), "tools", "pipelines-agent", "local_oauth_refresh.py"),
              env: {
                NODE_ENV: "development", PATH: process.env.PATH, Path: process.env.Path,
                SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT,
                TEMP: process.env.TEMP, TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE,
                APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
                PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1",
                PYTHONIOENCODING: "utf-8",
              },
            });
          }
          if (active.cancelled) break;
          event(run, { type: "job_failed", jobName, errorCode });
          end(run, "failed", { type: "finished" });
          return;
        }
        remainingRequests -= result.requestsUsed;
        event(run, { type: "job_finished", jobName, rowCount: result.rowCount, requestsUsed: result.requestsUsed, timingsMs: result.timingsMs, ...(result.sourcePrevalidation ? { sourcePrevalidation: result.sourcePrevalidation } : {}), ...(result.coverage ? { coverage: result.coverage } : {}) });
      }
      if (active.cancelled) end(run, "cancelled", { type: "cancelled" });
      else end(run, input.target.type === "flow" && plan.skippedSteps.length > 0 ? "partial" : "succeeded", { type: "finished" });
    } catch { end(run, "unknown", { type: "unknown", errorCode: "LOCAL_ORCHESTRATION_FAILED" }); }
    finally { store.active.delete(run.id); release(); }
  })();
  return run;
}

export function getExtract(tenantId: string, runId: string): ExtractRecord {
  if (!ID.test(tenantId) || !ID.test(runId)) throw new LocalPreviewError(400, "Identificador inválido.");
  const run = store.runs.get(runId);
  if (!run || run.tenantId !== tenantId) throw new LocalPreviewError(404, "Leitura não encontrada.");
  run.state = normalizeExtractState(run);
  return run;
}
export function cancelExtract(tenantId: string, runId: string): ExtractRecord {
  const run = getExtract(tenantId, runId);
  if (TERMINAL.has(run.state)) return run;
  const active = store.active.get(runId);
  if (!active) { end(run, "unknown", { type: "unknown", errorCode: "WORKER_NOT_FOUND" }); return run; }
  active.cancelled = true;
  active.child?.kill();
  return run;
}
