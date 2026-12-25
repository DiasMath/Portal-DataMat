import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalPreviewError } from "../src/lib/pipelines/local-api-preview.ts";
import { cancelExtract, getExtract, normalizeExtractInput, planExtractJobs, startExtract } from "../src/lib/pipelines/local-extract.ts";

const config = { root: "C:\\fixture", python: process.execPath, worker: "", allowedJobs: ["Job A", "Job B"] };
const input = { tenantId: "TEST_LOCAL_EXTRACT", target: { type: "job", jobName: "Job A" }, operation: "run", rows: 3 };
const waitTerminal = async (id) => {
  for (let attempt = 0; attempt < 100; attempt++) {
    const run = getExtract(input.tenantId, id);
    if (run.state !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error("worker não terminou");
};

test("pedido fechado exige job autorizado e limite pequeno", () => {
  assert.deepEqual(normalizeExtractInput(input, config), input);
  for (const bad of [
    { ...input, rows: 21 },
    { ...input, target: { type: "job", jobName: "Outro" } },
    { ...input, token: "secret" },
    { ...input, target: { type: "flow", flowId: "../x" } },
  ]) assert.throws(() => normalizeExtractInput(bad, config), LocalPreviewError);
});

test("flow só planeja jobs de fontes API explícitas e lista etapas ignoradas", () => {
  const flow = {
    id: "flow1", tenantId: input.tenantId,
    nodes: [
      { id: "src", kind: "source", label: "API", config: { type: "api" } },
      { id: "job", kind: "job", label: "Extrair", config: { mode: "extract_load", jobRef: "Job A" } },
      { id: "stg", kind: "stg", label: "STG", config: {} },
    ],
    edges: [{ source: "src", target: "job" }, { source: "job", target: "stg" }],
  };
  const target = { ...input, target: { type: "flow", flowId: "flow1" } };
  assert.deepEqual(planExtractJobs(target, config, flow), { jobs: ["Job A"], skippedSteps: ["stg: STG"] });
  assert.throws(() => planExtractJobs(target, config, { ...flow, tenantId: "OUTRO" }), LocalPreviewError);
  assert.throws(() => planExtractJobs(target, config, { ...flow, nodes: flow.nodes.map((node) => node.id === "src" ? { ...node, config: { type: "database" } } : node) }), LocalPreviewError);
});

test("flow importado vincula nome exato e omite jobs sem leitura API", () => {
  const flow = {
    id: "imported", tenantId: input.tenantId,
    nodes: [
      { id: "api", kind: "source", label: "API", config: { type: "api" } },
      { id: "file", kind: "source", label: "Planilha", config: { type: "google_sheets" } },
      { id: "a", kind: "job", label: "Job A", config: { mode: "extract_load" } },
      { id: "b", kind: "job", label: "Planilha", config: { mode: "extract_load" } },
      { id: "c", kind: "job", label: "Job não autorizado", config: { mode: "extract_load" } },
    ],
    edges: [{ source: "api", target: "a" }, { source: "file", target: "b" }, { source: "api", target: "c" }],
  };
  const target = { ...input, target: { type: "flow", flowId: "imported" } };
  const plan = planExtractJobs(target, config, flow);
  assert.deepEqual(plan.jobs, ["Job A"]);
  assert.equal(plan.skippedSteps.length, 2);
  assert.match(plan.skippedSteps[0], /Planilha/);
  assert.throws(() => planExtractJobs(target, config, { ...flow, nodes: flow.nodes.filter((node) => node.id !== "a") }), LocalPreviewError);
});

test("worker fake gera eventos reais, sem salvar linhas, e bloqueia concorrência", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pipeline-extract-test-"));
  try {
    const worker = join(dir, "worker.mjs");
    writeFileSync(worker, `setTimeout(() => console.log(JSON.stringify({status:'ok',mode:'preview',jobName:'Job A',sourceType:'api',columns:[{name:'id',dtype:'int'}],rows:[{id:123}],rowCount:1,truncated:false,timingsMs:{total:120,extraction:100,mapping:20},sourcePrevalidation:{state:'observed',sourceFields:['id'],missingSource:[],nullableTargets:[]}})),150);`);
    const run = startExtract(input, { ...config, worker }, { jobs: ["Job A"], skippedSteps: [] });
    assert.throws(() => startExtract(input, { ...config, worker }, { jobs: ["Job A"], skippedSteps: [] }), (error) => error instanceof LocalPreviewError && error.status === 409);
    const done = await waitTerminal(run.id);
    assert.equal(done.state, "succeeded");
    assert.deepEqual(done.events.map((event) => event.type), ["started", "job_started", "job_finished", "finished"]);
    assert.equal(done.events[2].rowCount, 1);
    assert.equal(done.events[2].sourcePrevalidation?.state, "observed");
    assert.equal(readFileSync(join(process.cwd(), ".local-pipeline-extract", "runs.json"), "utf8").includes('"id":123'), false);
    assert.throws(() => getExtract("OUTRO", run.id), (error) => error instanceof LocalPreviewError && error.status === 404);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("cancelamento encerra o worker e não anuncia sucesso", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pipeline-extract-test-"));
  try {
    const worker = join(dir, "worker.mjs");
    writeFileSync(worker, `setTimeout(() => console.log('{}'),5000);`);
    const run = startExtract(input, { ...config, worker }, { jobs: ["Job A"], skippedSteps: [] });
    cancelExtract(input.tenantId, run.id);
    const done = await waitTerminal(run.id);
    assert.equal(done.state, "cancelled");
    assert.equal(done.events.at(-1).type, "cancelled");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
