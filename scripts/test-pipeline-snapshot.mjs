import assert from "node:assert/strict";
import test from "node:test";
import { normalizePipelineSnapshot } from "../src/lib/pipelines/normalize-snapshot.ts";

function sample() {
  return {
    schemaVersion: 1,
    tenantId: "DEMO",
    source: "tenant_log",
    linesRead: 9,
    runs: [{
      startedAt: "2026-01-01T08:00:00.000",
      finishedAt: "2026-01-01T08:00:03.000",
      status: "observed",
      jobCount: 1,
      jobs: [{
        name: "Job de teste",
        startedAt: "2026-01-01T08:00:00.000",
        finishedAt: "2026-01-01T08:00:03.000",
        status: "succeeded",
        durationSeconds: 3,
        durationBasis: "measured",
        extractionSeconds: 2.5,
        confidence: "log_observed",
        stages: [{
          stage: "extraction",
          startedAt: "2026-01-01T08:00:00.000",
          finishedAt: "2026-01-01T08:00:02.500",
          durationSeconds: 2.5,
          basis: "measured",
        }, {
          stage: "load",
          startedAt: "2026-01-01T08:00:02.600",
          finishedAt: "2026-01-01T08:00:03.000",
          durationSeconds: 0.4,
          basis: "log_timestamps",
        }],
      }],
    }],
  };
}

test("preserva tempos medidos e derivados, sem declarar sucesso da run observada", () => {
  const result = normalizePipelineSnapshot(sample());
  const run = result.runs[0];
  const job = run.jobs[0];
  assert.equal(run.status, "unknown");
  assert.equal(run.source, "observed");
  assert.equal(job.status, "success");
  assert.equal(job.totalSeconds, 3);
  assert.equal(job.extractSeconds, 2.5);
  assert.equal(job.confidence, "measured");
  assert.deepEqual(job.stages?.map((stage) => stage.basis), ["measured", "log_timestamps"]);
  assert.equal(job.stages?.[1].durationSeconds, 0.4);
  assert.ok(!("rawRows" in job));
});

test("sucesso ambíguo do parser não vira sucesso do Portal", () => {
  const payload = sample();
  payload.runs[0].jobs[0].confidence = "ambiguous";
  const result = normalizePipelineSnapshot(payload);
  assert.equal(result.runs[0].jobs[0].status, "unknown");
  assert.equal(result.runs[0].jobs[0].confidence, "unknown");
  assert.equal(result.runs[0].evidence, "ambiguous");
});

test("run não confirmada preserva incerteza", () => {
  const payload = sample();
  payload.runs[0].status = "unconfirmed";
  const result = normalizePipelineSnapshot(payload);
  assert.equal(result.runs[0].status, "unknown");
  assert.equal(result.runs[0].evidence, "ambiguous");
});

test("linha de início sem evidência de processo não confirma execução ativa", () => {
  const payload = sample();
  payload.runs[0].status = "running";
  payload.runs[0].finishedAt = null;
  payload.runs[0].jobs[0].status = "running";
  payload.runs[0].jobs[0].finishedAt = null;
  payload.runs[0].jobs[0].durationSeconds = null;
  payload.runs[0].jobs[0].durationBasis = null;
  payload.runs[0].jobs[0].extractionSeconds = null;
  payload.runs[0].jobs[0].stages = [];
  const result = normalizePipelineSnapshot(payload);
  assert.equal(result.runs[0].status, "unknown");
  assert.equal(result.runs[0].evidence, "ambiguous");
  assert.equal(result.runs[0].jobs[0].status, "unknown");
  assert.equal(result.runs[0].jobs[0].evidence, "ambiguous");
});

test("preserva último início de etapa sem declarar job ativo", () => {
  const payload = sample();
  payload.runs[0].status = "running";
  payload.runs[0].finishedAt = null;
  const job = payload.runs[0].jobs[0];
  job.status = "running";
  job.finishedAt = null;
  job.durationSeconds = null;
  job.durationBasis = null;
  job.extractionSeconds = null;
  job.stages = [];
  job.lastStageStarted = { stage: "extraction", startedAt: "2026-01-01T08:00:01.000" };
  const normalized = normalizePipelineSnapshot(payload).runs[0].jobs[0];
  assert.equal(normalized.status, "unknown");
  assert.equal(normalized.evidence, "ambiguous");
  assert.deepEqual(normalized.lastStageStarted, job.lastStageStarted);
  job.confidence = "ambiguous";
  assert.throws(() => normalizePipelineSnapshot(payload), /Snapshot de pipeline inválido/);
});

test("rejeita snapshot malformado e métricas impossíveis", () => {
  const payload = sample();
  payload.runs[0].jobs[0].durationSeconds = -1;
  assert.throws(() => normalizePipelineSnapshot(payload), /Snapshot de pipeline inválido/);
  const mismatch = sample();
  mismatch.runs[0].jobCount = 2;
  assert.throws(() => normalizePipelineSnapshot(mismatch), /Snapshot de pipeline inválido/);
});
