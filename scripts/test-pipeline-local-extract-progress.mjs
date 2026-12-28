import assert from "node:assert/strict";
import test from "node:test";
import { summarizeLocalExtractProgress } from "../src/lib/pipelines/local-extract-progress.ts";

const at = "2026-12-28T10:00:00.000Z";
const jobs = ["A", "B", "C"];

test("conta jobs concluídos e identifica apenas o job ativo", () => {
  const run = { state: "running", plannedJobs: jobs, events: [
    { type: "job_started", jobName: "A", at }, { type: "job_finished", jobName: "A", at },
    { type: "job_started", jobName: "B", at },
  ] };
  assert.deepEqual(summarizeLocalExtractProgress(run), { planned: 3, finished: 1, runningJob: run.events[2] });
});

test("falha e cancelamento não deixam um cronômetro de job ativo", () => {
  const events = [{ type: "job_started", jobName: "A", at }];
  for (const state of ["failed", "cancelled", "unknown"]) {
    assert.deepEqual(summarizeLocalExtractProgress({ state, plannedJobs: jobs, events }), { planned: 3, finished: 0, runningJob: null });
  }
});

test("histórico anterior ao plano não inventa porcentagem", () => {
  assert.deepEqual(summarizeLocalExtractProgress({ state: "partial", events: [{ type: "job_finished", jobName: "A", at }] }), { planned: 0, finished: 0, runningJob: null });
});
