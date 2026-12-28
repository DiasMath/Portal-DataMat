import type {
  JobStageTiming,
  JobTiming,
  PipelineRun,
  PipelineStatus,
  TimingConfidence,
} from "./types";

/** Whitelisted projection of the read-only Python tenant-log parser output. */
export interface NormalizedPipelineSnapshot {
  schemaVersion: 1;
  tenantId: string;
  source: "tenant_log";
  linesRead: number;
  runs: PipelineRun[];
}

type RecordValue = Record<string, unknown>;
const TENANT = /^[A-Za-z0-9_-]{1,64}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})?$/;
const STAGES = new Set<JobStageTiming["stage"]>(["extraction", "normalization", "mapping", "validation", "load"]);

function invalid(): never {
  throw new Error("Snapshot de pipeline inválido");
}

function record(value: unknown): RecordValue {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as RecordValue;
}

function text(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) invalid();
  return value;
}

function timestamp(value: unknown, optional = false): string | null {
  if (value == null && optional) return null;
  if (typeof value !== "string" || !TIMESTAMP.test(value) || !Number.isFinite(Date.parse(value))) invalid();
  return value;
}

function number(value: unknown, optional = false): number | null {
  if (value == null && optional) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) invalid();
  return value;
}

function integer(value: unknown): number {
  const result = number(value);
  if (result === null || !Number.isSafeInteger(result)) invalid();
  return result;
}

function array(value: unknown, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) invalid();
  return value;
}

function stage(value: unknown): JobStageTiming {
  const item = record(value);
  if (!STAGES.has(item.stage as JobStageTiming["stage"])) invalid();
  if (item.basis !== "measured" && item.basis !== "log_timestamps") invalid();
  const startedAt = timestamp(item.startedAt);
  const endedAt = timestamp(item.finishedAt);
  if (!startedAt || !endedAt || Date.parse(endedAt) < Date.parse(startedAt)) invalid();
  const durationSeconds = number(item.durationSeconds);
  if (durationSeconds === null) invalid();
  return {
    stage: item.stage as JobStageTiming["stage"],
    startedAt,
    endedAt,
    durationSeconds,
    basis: item.basis,
  };
}

function job(value: unknown, runId: string, position: number): JobTiming {
  const item = record(value);
  const name = text(item.name, 200);
  const startedAt = timestamp(item.startedAt, true);
  const endedAt = timestamp(item.finishedAt, true);
  if (startedAt && endedAt && Date.parse(endedAt) < Date.parse(startedAt)) invalid();
  if (!["succeeded", "failed", "running", "unknown"].includes(item.status as string)) invalid();
  if (!["log_observed", "ambiguous"].includes(item.confidence as string)) invalid();
  if (![null, "measured", "log_timestamps", "failure_logged"].includes(item.durationBasis as string | null)) invalid();
  const totalSeconds = number(item.durationSeconds, true);
  const extractSeconds = number(item.extractionSeconds, true);
  let lastStageStarted: JobTiming["lastStageStarted"] = null;
  if (item.lastStageStarted != null) {
    const marker = record(item.lastStageStarted);
    if (item.status !== "running" || item.confidence !== "log_observed" || endedAt || !startedAt
      || !STAGES.has(marker.stage as JobStageTiming["stage"])) invalid();
    const markerAt = timestamp(marker.startedAt);
    if (!markerAt || Date.parse(markerAt) < Date.parse(startedAt)) invalid();
    lastStageStarted = { stage: marker.stage as JobStageTiming["stage"], startedAt: markerAt };
  }
  let status: PipelineStatus = "unknown";
  if (item.status === "failed") status = "failed";
  else if (item.status === "succeeded" && item.confidence === "log_observed") status = "success";
  let confidence: TimingConfidence = "unknown";
  if (item.confidence === "log_observed" && totalSeconds !== null) {
    if (item.durationBasis === "measured" || item.durationBasis === "failure_logged") confidence = "measured";
    else if (item.durationBasis === "log_timestamps") confidence = "derived";
  }
  return {
    id: `${runId}:job:${position}`,
    name,
    status,
    startedAt,
    endedAt,
    totalSeconds,
    extractSeconds,
    confidence,
    // A linha de início não prova que o processo ainda esteja ativo.
    evidence: item.status === "running" ? "ambiguous" : item.confidence as JobTiming["evidence"],
    lastStageStarted,
    stages: array(item.stages, 10).map(stage),
  };
}

function run(value: unknown, tenantId: string, position: number): PipelineRun {
  const item = record(value);
  const startedAt = timestamp(item.startedAt);
  const endedAt = timestamp(item.finishedAt, true);
  if (!startedAt || (endedAt && Date.parse(endedAt) < Date.parse(startedAt))) invalid();
  if (!["observed", "unconfirmed", "failed", "running"].includes(item.status as string)) invalid();
  const id = `log:${tenantId}:${startedAt}:${position}`;
  const jobs = array(item.jobs, 500).map((value, index) => job(value, id, index));
  if (integer(item.jobCount) !== jobs.length) invalid();
  // "observed" means the parser saw a run boundary, not that the ETL succeeded.
  // Só um sinal independente do processo/ponte poderá confirmar estado ativo.
  const status: PipelineStatus = item.status === "failed" ? "failed" : "unknown";
  return {
    id,
    tenantId,
    source: "observed",
    status,
    startedAt,
    endedAt,
    jobs,
    evidence: item.status === "unconfirmed" || item.status === "running" || jobs.some((value) => value.evidence === "ambiguous")
      ? "ambiguous" : "log_observed",
  };
}

export function normalizePipelineSnapshot(input: unknown): NormalizedPipelineSnapshot {
  const snapshot = record(input);
  if (snapshot.schemaVersion !== 1 || snapshot.source !== "tenant_log") invalid();
  const tenantId = text(snapshot.tenantId, 64);
  if (!TENANT.test(tenantId)) invalid();
  return {
    schemaVersion: 1,
    tenantId,
    source: "tenant_log",
    linesRead: integer(snapshot.linesRead),
    runs: array(snapshot.runs, 100).map((value, index) => run(value, tenantId, index)),
  };
}
