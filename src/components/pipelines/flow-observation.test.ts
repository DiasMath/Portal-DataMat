import assert from "node:assert/strict";
import test from "node:test";
import { projectJobObservations } from "./flow-observation.ts";
import type { JobTiming } from "../../lib/pipelines/types";

const nodes = [
  { id: "job_1", data: { kind: "job", label: "Carga STG Bling Nota Fiscal" } },
  { id: "job_2", data: { kind: "job", label: "Carga STG Bling Item" } },
  { id: "source", data: { kind: "source", label: "Bling" } },
];

function job(name: string, changes: Partial<JobTiming> = {}): JobTiming {
  return { id: "run:job", name, status: "success", startedAt: null, endedAt: null, totalSeconds: 21.5, extractSeconds: null, confidence: "measured", evidence: "log_observed", ...changes };
}

test("mostra somente status e tempo de um job observado com correspondência única", () => {
  const result = projectJobObservations(nodes, { tenantId: "LOJAJUNTOS", jobs: [job(" carga stg bling nota fiscal ")] }, "LOJAJUNTOS");
  assert.deepEqual(result.get("job_1"), { status: "success", totalSeconds: 21.5, confidence: "measured", stages: [] });
  assert.equal(result.has("job_2"), false);
  assert.equal(result.has("source"), false);
});

test("sem snapshot, evidência ambígua ou tenant divergente permanece neutro", () => {
  assert.equal(projectJobObservations(nodes, null, "LOJAJUNTOS").size, 0);
  assert.equal(projectJobObservations(nodes, { tenantId: "OUTRO", jobs: [job(nodes[0].data.label)] }, "LOJAJUNTOS").size, 0);
  assert.equal(projectJobObservations(nodes, { tenantId: "LOJAJUNTOS", jobs: [job(nodes[0].data.label, { evidence: "ambiguous", status: "failed" })] }, "LOJAJUNTOS").size, 0);
});

test("nomes repetidos não atribuem status ao nó errado e tempo desconhecido não é exibido", () => {
  assert.equal(projectJobObservations(nodes, { tenantId: "LOJAJUNTOS", jobs: [job(nodes[0].data.label), job(nodes[0].data.label)] }, "LOJAJUNTOS").size, 0);
  assert.equal(projectJobObservations([...nodes, { id: "duplicado", data: { kind: "job", label: nodes[0].data.label } }], { tenantId: "LOJAJUNTOS", jobs: [job(nodes[0].data.label)] }, "LOJAJUNTOS").size, 0);
  const result = projectJobObservations(nodes, { tenantId: "LOJAJUNTOS", jobs: [job(nodes[1].data.label, { status: "unknown", confidence: "unknown" })] }, "LOJAJUNTOS");
  assert.deepEqual(result.get("job_2"), { status: "unknown", totalSeconds: null, confidence: "unknown", stages: [] });
});

test("último marcador aparece apenas com job único e continua sem estado confirmado", () => {
  const marker = { stage: "extraction" as const, startedAt: "2026-01-01T08:00:00.000" };
  const running = job(nodes[0].data.label, { status: "unknown", evidence: "ambiguous", confidence: "unknown", totalSeconds: null, lastStageStarted: marker });
  const result = projectJobObservations(nodes, { tenantId: "LOJAJUNTOS", jobs: [running] }, "LOJAJUNTOS");
  assert.deepEqual(result.get("job_1"), { status: "unknown", totalSeconds: null, confidence: "unknown", stages: [], lastStageStarted: marker });
  assert.equal(projectJobObservations(nodes, { tenantId: "LOJAJUNTOS", jobs: [running, running] }, "LOJAJUNTOS").size, 0);
});

test("projeta apenas tempos de etapas com duração e base válidas", () => {
  const extraction = { stage: "extraction" as const, startedAt: "2026-01-01T08:00:00", endedAt: "2026-01-01T08:00:04", durationSeconds: 4, basis: "measured" as const };
  const result = projectJobObservations(nodes, { tenantId: "LOJAJUNTOS", jobs: [job(nodes[0].data.label, { stages: [extraction, { ...extraction, durationSeconds: -1 }] })] }, "LOJAJUNTOS");
  assert.deepEqual(result.get("job_1")?.stages, [extraction]);
});
