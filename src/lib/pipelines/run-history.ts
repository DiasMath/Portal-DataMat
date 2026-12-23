import { createHash } from "node:crypto";
import type { PipelineRun } from "./types";

export const MAX_HISTORY_PER_TENANT = 200;
export const MAX_INGEST_HISTORY_RUNS = 50;
export const MAX_HISTORY_PAGE_SIZE = 50;

export type HistoricalRun = { id: string; startedAtMillis: number; run: PipelineRun };
export type HistoricalRunSummary = {
  id: string;
  tenantId: string;
  status: PipelineRun["status"];
  startedAt: string;
  endedAt: string | null;
  jobCount: number;
  evidence: PipelineRun["evidence"];
  source: PipelineRun["source"];
  verification?: PipelineRun["verification"];
};

export function historicalRunId(tenantId: string, startedAt: string): string {
  return "log-" + createHash("sha256").update(`${tenantId}\0${Date.parse(startedAt)}`).digest("hex").slice(0, 40);
}

export function historyDigest(items: HistoricalRun[]): string {
  return createHash("sha256").update(JSON.stringify(items.map((item) => item.run))).digest("hex");
}

export function ambiguousRunCount(runs: PipelineRun[]): number {
  return ambiguousRunStarts(runs).length;
}

export function ambiguousRunStarts(runs: PipelineRun[]): number[] {
  const counts = new Map<number, number>();
  for (const run of runs) {
    const start = Date.parse(run.startedAt);
    counts.set(start, (counts.get(start) ?? 0) + 1);
  }
  return [...counts].filter(([, count]) => count > 1).map(([start]) => start);
}

export function mergeAmbiguousStarts(previous: unknown, incoming: number[]): number[] {
  const kept = Array.isArray(previous) ? previous.filter((value): value is number => Number.isSafeInteger(value) && value >= 0) : [];
  return [...new Set([...kept, ...incoming])].sort((a, b) => b - a).slice(0, MAX_HISTORY_PER_TENANT);
}

export function isQuarantinedHistory(data: { ambiguous?: unknown } | undefined): boolean {
  return data?.ambiguous === true;
}

export function historicalRuns(tenantId: string, runs: PipelineRun[]): HistoricalRun[] {
  const startCounts = new Map<number, number>();
  for (const run of runs) {
    const start = Date.parse(run.startedAt);
    startCounts.set(start, (startCounts.get(start) ?? 0) + 1);
  }
  // Sem ID próprio da origem, duas runs com o mesmo início são ambíguas.
  // Ignorá-las evita que o recorte das últimas 50 mude a identidade.
  return [...runs].sort((left, right) => Date.parse(left.startedAt) - Date.parse(right.startedAt))
    .filter((run) => startCounts.get(Date.parse(run.startedAt)) === 1)
    .slice(-MAX_INGEST_HISTORY_RUNS).map((run) => {
      // Apenas chave estável para leitura. Não é ID de comando nem de execução do _PY.
      const id = historicalRunId(tenantId, run.startedAt);
      const stable: PipelineRun = {
        ...run,
        id,
        jobs: run.jobs.map((job, index) => ({ ...job, id: `${id}:job:${index}` })),
      };
      return { id, startedAtMillis: Date.parse(run.startedAt), run: stable };
    });
}

export function shouldReplaceHistoricalRun(previous: PipelineRun | null, incoming: PipelineRun): boolean {
  if (!previous) return true;
  if (previous.verification && !incoming.verification) return false;
  if (incoming.status === "failed" && previous.status !== "failed") return true;
  if (previous.status === "failed" && incoming.status !== "failed") return false;
  if (previous.endedAt && !incoming.endedAt) return false;
  if (previous.jobs.length > incoming.jobs.length) return false;
  const completed = (run: PipelineRun) => run.jobs.filter((job) => job.endedAt !== null).length;
  return completed(incoming) >= completed(previous);
}

export function shouldKeepLastRun(previous: PipelineRun | null | undefined, previousLines: unknown, incoming: PipelineRun | null, incomingLines: number): boolean {
  if (!previous) return false;
  const previousStart = Date.parse(previous.startedAt);
  const incomingStart = incoming ? Date.parse(incoming.startedAt) : NaN;
  if (!Number.isFinite(previousStart)) return false;
  if (!Number.isFinite(incomingStart) || incomingStart < previousStart) return true;
  if (incomingStart > previousStart) return false;
  if (typeof previousLines === "number" && incomingLines < previousLines) return true;
  return !shouldReplaceHistoricalRun(previous, incoming!);
}

export function summarizeHistoricalRun(run: PipelineRun): HistoricalRunSummary {
  return {
    id: run.id,
    tenantId: run.tenantId,
    status: run.status,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    jobCount: run.jobs.length,
    evidence: run.evidence,
    source: run.source,
    verification: run.verification,
  };
}

export function historyPageSize(value: string | null): number {
  if (value === null) return 20;
  if (!/^[1-9]\d*$/.test(value)) throw new Error("Limite inválido.");
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit > MAX_HISTORY_PAGE_SIZE) throw new Error("Limite inválido.");
  return limit;
}

export function parseHistoryTenant(value: string | null, allowed = process.env.PIPELINE_AGENT_TENANTS ?? ""): string {
  if (!value || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new Error("Tenant inválido.");
  if (!allowed.split(",").map((item) => item.trim()).includes(value)) throw new Error("Tenant não permitido.");
  return value;
}

export function parseHistoryCursor(value: string | null): string | null {
  if (value === null) return null;
  if (!/^log-[a-f0-9]{40}$/.test(value)) throw new Error("Cursor inválido.");
  return value;
}
