import type { PipelineInventory } from "./inventory";
import type { PipelineRun } from "./types";

export type CoverageStatus = "unknown" | "no_snapshot" | "available" | "ambiguous";
export type CoverageJob = { id: string; name: string; observation: "observed" | "not_observed" | "ambiguous" | "unknown" };
export type CoverageView = {
  tenantId: string;
  status: CoverageStatus;
  inventoryCapturedAt: string | null;
  snapshotReceivedAt: string | null;
  counts: { catalogJobs: number; matched: number; notObserved: number; ambiguous: number; unlistedObserved: number };
  jobs: CoverageJob[];
};

function nameKey(value: string): string { return value.trim().normalize("NFKC").toLocaleLowerCase("pt-BR"); }

export function createCoverageView(tenantId: string, inventory: PipelineInventory | null, snapshot: { receivedAt?: unknown; lastRun?: unknown; ambiguousRunCount?: unknown } | null): CoverageView {
  const scopedInventory = inventory?.tenantId === tenantId ? inventory : null;
  const jobs = scopedInventory?.jobs ?? [];
  const blank = { catalogJobs: jobs.length, matched: 0, notObserved: 0, ambiguous: 0, unlistedObserved: 0 };
  const snapshotReceivedAt = typeof snapshot?.receivedAt === "string" && Number.isFinite(Date.parse(snapshot.receivedAt)) ? snapshot.receivedAt : null;
  const unknownJobs = jobs.map((job) => ({ id: job.id, name: job.name, observation: "unknown" as const }));
  if (!scopedInventory) return { tenantId, status: "unknown", inventoryCapturedAt: null, snapshotReceivedAt, counts: blank, jobs: [] };
  const inventoryCapturedAt = scopedInventory.capturedAt;
  const run = snapshot?.lastRun && typeof snapshot.lastRun === "object" ? snapshot.lastRun as PipelineRun : null;
  if (!run || run.tenantId !== tenantId || !Array.isArray(run.jobs)) {
    const ambiguous = typeof snapshot?.ambiguousRunCount === "number" && snapshot.ambiguousRunCount > 0;
    return { tenantId, status: ambiguous ? "ambiguous" : "no_snapshot", inventoryCapturedAt, snapshotReceivedAt, counts: blank, jobs: unknownJobs };
  }
  const catalogCounts = new Map<string, number>();
  jobs.forEach((job) => catalogCounts.set(nameKey(job.name), (catalogCounts.get(nameKey(job.name)) ?? 0) + 1));
  const logCounts = new Map<string, number>();
  run.jobs.forEach((job) => {
    if (job && typeof job.name === "string" && job.name.trim()) {
      const key = nameKey(job.name);
      logCounts.set(key, (logCounts.get(key) ?? 0) + 1);
    }
  });
  const result: CoverageJob[] = jobs.map((job) => {
    const key = nameKey(job.name);
    const catalogCount = catalogCounts.get(key) ?? 0;
    const logCount = logCounts.get(key) ?? 0;
    const observation = catalogCount > 1 || logCount > 1 ? "ambiguous" : logCount === 1 ? "observed" : "not_observed";
    return { id: job.id, name: job.name, observation };
  });
  const counts = {
    catalogJobs: jobs.length,
    matched: result.filter((job) => job.observation === "observed").length,
    notObserved: result.filter((job) => job.observation === "not_observed").length,
    ambiguous: result.filter((job) => job.observation === "ambiguous").length,
    unlistedObserved: [...logCounts].filter(([key]) => !catalogCounts.has(key)).reduce((total, [, count]) => total + count, 0),
  };
  return { tenantId, status: counts.ambiguous > 0 ? "ambiguous" : "available", inventoryCapturedAt, snapshotReceivedAt, counts, jobs: result };
}
