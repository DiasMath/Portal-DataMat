import { createCoverageView, type CoverageStatus } from "./coverage";
import type { PipelineInventory } from "./inventory";
import type { JobTiming, PipelineRun } from "./types";

export type Freshness = { state: "fresh" | "stale" | "unknown" | "missing"; receivedAt?: string | null; startedAt?: string | null; ageSeconds: number | null };
export type HealthView = {
  tenantId: string;
  status: CoverageStatus;
  heartbeat: Freshness;
  runFreshness: Freshness;
  etlStatus: "success" | "failed" | "partial" | "unknown";
  durationCoverage: { catalogJobs: number; matchedJobs: number; jobsWithTotal: number; jobsWithExtraction: number; stageCounts: { extraction: number; normalization: number; mapping: number; validation: number; load: number } };
  slowestJobs: Array<{ id: string; name: string; totalSeconds: number; confidence: JobTiming["confidence"] }>;
};

const offsetPattern = /(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
function freshness(raw: unknown, thresholdMs: number, now: number): { state: Freshness["state"]; value: string | null; ageSeconds: number | null } {
  if (raw === null || raw === undefined) return { state: "missing", value: null, ageSeconds: null };
  if (typeof raw !== "string" || !offsetPattern.test(raw)) return { state: "unknown", value: null, ageSeconds: null };
  const millis = Date.parse(raw);
  const age = now - millis;
  if (!Number.isFinite(millis) || age < -300_000) return { state: "unknown", value: null, ageSeconds: null };
  return { state: age <= thresholdMs ? "fresh" : "stale", value: raw, ageSeconds: Math.max(0, Math.floor(age / 1000)) };
}
function nameKey(value: string): string { return value.trim().normalize("NFKC").toLocaleLowerCase("pt-BR"); }

export function healthAllowedTenants(inventoryConfigured = process.env.PIPELINE_INVENTORY_TENANTS ?? "", snapshotConfigured = process.env.PIPELINE_AGENT_TENANTS ?? ""): string[] {
  const idPattern = /^[A-Za-z0-9_-]{1,64}$/;
  const inventory = new Set(inventoryConfigured.split(",").map((item) => item.trim()).filter((item) => idPattern.test(item)));
  return [...new Set(snapshotConfigured.split(",").map((item) => item.trim()).filter((item) => idPattern.test(item) && inventory.has(item)))].sort();
}

export function createHealthView(tenantId: string, inventory: PipelineInventory | null, snapshot: { receivedAt?: unknown; lastRun?: unknown; ambiguousRunCount?: unknown } | null, now = Date.now()): HealthView {
  const scopedInventory = inventory?.tenantId === tenantId ? inventory : null;
  const scopedSnapshot = snapshot && (!("tenantId" in snapshot) || snapshot.tenantId === tenantId) ? snapshot : null;
  const coverage = createCoverageView(tenantId, scopedInventory, scopedSnapshot);
  const heartbeatValue = freshness(scopedSnapshot?.receivedAt, 5 * 60_000, now);
  const heartbeat: Freshness = { state: heartbeatValue.state, receivedAt: heartbeatValue.value, ageSeconds: heartbeatValue.ageSeconds };
  const run = scopedSnapshot?.lastRun && typeof scopedSnapshot.lastRun === "object" ? scopedSnapshot.lastRun as PipelineRun : null;
  const trustworthyRun = run?.tenantId === tenantId && Array.isArray(run.jobs) && coverage.status !== "ambiguous" ? run : null;
  const runValue = freshness(trustworthyRun?.startedAt, 36 * 60 * 60_000, now);
  const runFreshness: Freshness = { state: runValue.state, startedAt: runValue.value, ageSeconds: runValue.ageSeconds };
  const etl = trustworthyRun?.verification?.source === "execution_logger_readonly" ? trustworthyRun.verification.etl.status : null;
  const etlStatus = etl === "success" || etl === "failed" || etl === "partial" ? etl : "unknown";
  const stageCounts = { extraction: 0, normalization: 0, mapping: 0, validation: 0, load: 0 };
  const durationCoverage = { catalogJobs: coverage.counts.catalogJobs, matchedJobs: 0, jobsWithTotal: 0, jobsWithExtraction: 0, stageCounts };
  const slowestJobs: HealthView["slowestJobs"] = [];
  if (scopedInventory && trustworthyRun) {
    const logJobs = new Map<string, JobTiming[]>();
    trustworthyRun.jobs.forEach((job) => {
      if (job && typeof job.name === "string") {
        const key = nameKey(job.name);
        logJobs.set(key, [...(logJobs.get(key) ?? []), job]);
      }
    });
    for (const catalog of coverage.jobs) {
      if (catalog.observation !== "observed") continue;
      const candidates = logJobs.get(nameKey(catalog.name));
      if (!candidates || candidates.length !== 1) continue;
      const job = candidates[0];
      // A name match alone does not make a log line's timing trustworthy.
      if (job.evidence === "ambiguous") continue;
      durationCoverage.matchedJobs++;
      if ((job.confidence === "measured" || job.confidence === "derived") && typeof job.totalSeconds === "number" && Number.isFinite(job.totalSeconds) && job.totalSeconds >= 0) {
        durationCoverage.jobsWithTotal++;
        slowestJobs.push({ id: catalog.id, name: catalog.name, totalSeconds: job.totalSeconds, confidence: job.confidence });
      }
      if (typeof job.extractSeconds === "number" && Number.isFinite(job.extractSeconds) && job.extractSeconds >= 0) durationCoverage.jobsWithExtraction++;
      if (Array.isArray(job.stages)) {
        const seen = new Set<string>();
        job.stages.forEach((stage) => {
          if (stage && stage.stage in stageCounts && !seen.has(stage.stage) && typeof stage.durationSeconds === "number" && Number.isFinite(stage.durationSeconds) && stage.durationSeconds >= 0) {
            stageCounts[stage.stage as keyof typeof stageCounts]++;
            seen.add(stage.stage);
          }
        });
      }
    }
  }
  slowestJobs.sort((left, right) => right.totalSeconds - left.totalSeconds || left.id.localeCompare(right.id));
  return { tenantId, status: coverage.status, heartbeat, runFreshness, etlStatus, durationCoverage, slowestJobs: slowestJobs.slice(0, 5) };
}
