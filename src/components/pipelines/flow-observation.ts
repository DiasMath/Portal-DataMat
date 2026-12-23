import type { JobStageTiming, PipelineRun } from "../../lib/pipelines/types";

export type JobObservation = {
  status: "success" | "failed" | "unknown";
  totalSeconds: number | null;
  confidence: "measured" | "derived" | "unknown";
  lastStageStarted?: { stage: JobStageTiming["stage"]; startedAt: string };
  stages: JobStageTiming[];
};

type JobNode = { id: string; data: { kind: string; label: string } };

function nameKey(value: string): string {
  return value.trim().normalize("NFKC").toLocaleLowerCase("pt-BR");
}

export function projectJobObservations(nodes: readonly JobNode[], run: Pick<PipelineRun, "tenantId" | "jobs"> | null, tenantId: string): ReadonlyMap<string, JobObservation> {
  const observed = new Map<string, JobObservation>();
  if (!run || run.tenantId !== tenantId || !Array.isArray(run.jobs)) return observed;
  const flowJobs = nodes.filter((node) => node.data.kind === "job" && node.data.label.trim());
  const flowCounts = new Map<string, number>();
  for (const node of flowJobs) flowCounts.set(nameKey(node.data.label), (flowCounts.get(nameKey(node.data.label)) ?? 0) + 1);
  const runJobs = new Map<string, typeof run.jobs>();
  for (const job of run.jobs) {
    if (!job || typeof job.name !== "string" || !job.name.trim()) continue;
    const key = nameKey(job.name);
    runJobs.set(key, [...(runJobs.get(key) ?? []), job]);
  }
  for (const node of flowJobs) {
    const key = nameKey(node.data.label);
    const matches = runJobs.get(key);
    if (flowCounts.get(key) !== 1 || matches?.length !== 1) continue;
    const job = matches[0];
    const marker = job.status === "unknown" && job.lastStageStarted && job.evidence === "ambiguous" ? job.lastStageStarted : null;
    if (job.evidence !== "log_observed" && !marker) continue;
    const status = job.status === "success" || job.status === "failed" ? job.status : "unknown";
    const confidence = job.confidence === "measured" || job.confidence === "derived" ? job.confidence : "unknown";
    const totalSeconds = confidence !== "unknown" && typeof job.totalSeconds === "number" && Number.isFinite(job.totalSeconds) && job.totalSeconds >= 0 ? job.totalSeconds : null;
    const stages = Array.isArray(job.stages) ? job.stages.filter((stage): stage is JobStageTiming =>
      stage != null && ["extraction", "normalization", "mapping", "validation", "load"].includes(stage.stage)
      && Number.isFinite(stage.durationSeconds) && stage.durationSeconds >= 0
      && (stage.basis === "measured" || stage.basis === "log_timestamps")) : [];
    observed.set(node.id, { status, totalSeconds, confidence, stages, ...(marker ? { lastStageStarted: marker } : {}) });
  }
  return observed;
}
