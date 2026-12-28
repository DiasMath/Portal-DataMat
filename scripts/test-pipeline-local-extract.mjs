import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalPreviewError } from "../src/lib/pipelines/local-api-preview.ts";
import { cancelExtract, getExtract, normalizeExtractInput, normalizeExtractState, planExtractJobs, startExtract } from "../src/lib/pipelines/local-extract.ts";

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

test("histórico antigo de flow com etapas ignoradas é exibido como parcial", () => {
  const flow = { type: "flow", flowId: "antigo" };
  assert.equal(normalizeExtractState({ state: "succeeded", target: flow, skippedSteps: ["stg: STG"] }), "partial");
  assert.equal(normalizeExtractState({ state: "succeeded", target: flow, skippedSteps: [] }), "succeeded");
  assert.equal(normalizeExtractState({ state: "failed", target: flow, skippedSteps: ["stg: STG"] }), "failed");
  assert.equal(normalizeExtractState({ state: "succeeded", target: input.target, skippedSteps: ["stg: STG"] }), "succeeded");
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
    writeFileSync(worker, `setTimeout(() => console.log(JSON.stringify({status:'ok',mode:'preview',jobName:'Job A',sourceType:'api',columns:[{name:'id',dtype:'int'}],rows:[{id:123}],rowCount:1,truncated:false,requestsUsed:2,timingsMs:{total:120,extraction:100,mapping:20},sourcePrevalidation:{state:'observed',sourceFields:['id'],missingSource:[],nullableTargets:[]}})),150);`);
    const run = startExtract(input, { ...config, worker }, { jobs: ["Job A"], skippedSteps: [] });
    assert.deepEqual(run.plannedJobs, ["Job A"]);
    assert.throws(() => startExtract(input, { ...config, worker }, { jobs: ["Job A"], skippedSteps: [] }), (error) => error instanceof LocalPreviewError && error.status === 409);
    const done = await waitTerminal(run.id);
    assert.equal(done.state, "succeeded");
    assert.deepEqual(done.events.map((event) => event.type), ["started", "job_started", "job_finished", "finished"]);
    assert.equal(done.events[2].rowCount, 1);
    assert.equal(done.events[2].requestsUsed, 2);
    assert.equal(done.events[2].sourcePrevalidation?.state, "observed");
    assert.equal(readFileSync(join(process.cwd(), ".local-pipeline-extract", "runs.json"), "utf8").includes('"id":123'), false);
    assert.throws(() => getExtract("OUTRO", run.id), (error) => error instanceof LocalPreviewError && error.status === 404);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("flow com etapas ignoradas termina parcial mesmo após todos os jobs API", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pipeline-extract-partial-"));
  try {
    const worker = join(dir, "worker.mjs");
    writeFileSync(worker, `const a=process.argv;const job=a[a.indexOf('--job')+1];console.log(JSON.stringify({status:'ok',mode:'preview',jobName:job,sourceType:'api',columns:[],rows:[],rowCount:0,truncated:false,requestsUsed:1,timingsMs:{total:1}}));`);
    const flow = { ...input, target: { type: "flow", flowId: "flow-partial" } };
    const run = startExtract(flow, { ...config, worker }, { jobs: ["Job A", "Job B"], skippedSteps: ["stg: STG"] });
    const done = await waitTerminal(run.id);
    assert.equal(done.state, "partial");
    assert.deepEqual(done.plannedJobs, ["Job A", "Job B"]);
    assert.deepEqual(done.skippedSteps, ["stg: STG"]);
    assert.deepEqual(done.events.filter((event) => event.type === "job_finished").map((event) => event.jobName), ["Job A", "Job B"]);
    assert.equal(done.events.at(-1).type, "finished");
    assert.equal(cancelExtract(input.tenantId, run.id).state, "partial");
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

test("cancelamento durante espera OAuth mantém leitura cancelada", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pipeline-extract-oauth-cancel-"));
  try {
    const worker = join(dir, "worker.mjs");
    writeFileSync(worker, `console.log(JSON.stringify({status:'error',errorCode:'AUTH_EXPIRED'}));`);
    let enterRefresh;
    const entered = new Promise((resolve) => { enterRefresh = resolve; });
    let finishRefresh;
    const refresh = new Promise((resolve) => { finishRefresh = resolve; });
    const run = startExtract(input, { ...config, worker }, { jobs: ["Job A"], skippedSteps: [] }, {
      refreshEnabled: () => true,
      refreshOAuth: async () => { enterRefresh(); return refresh; },
    });
    await Promise.race([entered, new Promise((_, reject) => setTimeout(() => reject(new Error("refresh não iniciou")), 3000))]);
    cancelExtract(input.tenantId, run.id);
    finishRefresh("AUTH_REFRESH_READY");
    const done = await waitTerminal(run.id);
    assert.equal(done.state, "cancelled");
    assert.equal(done.events.at(-1).type, "cancelled");
    assert.equal(done.events.some((event) => event.type === "job_failed"), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("flow consome no máximo 75 GETs e interrompe antes de iniciar o próximo job", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pipeline-extract-budget-"));
  try {
    const worker = join(dir, "worker.mjs");
    writeFileSync(worker, `const a=process.argv;const job=a[a.indexOf('--job')+1];const budget=Number(a[a.indexOf('--request-budget')+1]);console.log(JSON.stringify({status:'ok',mode:'preview',jobName:job,sourceType:'api',columns:[],rows:[],rowCount:0,truncated:false,requestsUsed:budget,timingsMs:{total:1}}));`);
    const flow = { ...input, target: { type: "flow", flowId: "flow-budget" } };
    const run = startExtract(flow, { ...config, worker }, { jobs: ["Job A", "Job B", "Job C", "Job D"], skippedSteps: ["stg: STG"] });
    const done = await waitTerminal(run.id);
    assert.equal(done.state, "failed");
    assert.deepEqual(done.events.filter((event) => event.type === "job_finished").map((event) => event.requestsUsed), [25, 25, 25]);
    assert.equal(done.events.filter((event) => event.type === "job_started").length, 3);
    assert.deepEqual(done.events.at(-1), { seq: 8, at: done.events.at(-1).at, type: "finished", errorCode: "BUDGET_EXCEEDED" });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("quota restante é passada ao worker e resposta acima dela falha fechada", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pipeline-extract-budget-"));
  try {
    const worker = join(dir, "worker.mjs");
    writeFileSync(worker, `const a=process.argv;const job=a[a.indexOf('--job')+1];const budget=Number(a[a.indexOf('--request-budget')+1]);const used=job==='Job D'?budget+1:24;console.log(JSON.stringify({status:'ok',mode:'preview',jobName:job,sourceType:'api',columns:[],rows:[],rowCount:0,truncated:false,requestsUsed:used,timingsMs:{total:1}}));`);
    const flow = { ...input, target: { type: "flow", flowId: "flow-budget-2" } };
    const run = startExtract(flow, { ...config, worker }, { jobs: ["Job A", "Job B", "Job C", "Job D", "Job E"], skippedSteps: [] });
    const done = await waitTerminal(run.id);
    assert.equal(done.state, "failed");
    assert.deepEqual(done.events.filter((event) => event.type === "job_finished").map((event) => event.requestsUsed), [24, 24, 24]);
    assert.equal(done.events.filter((event) => event.type === "job_started").length, 4);
    assert.equal(done.events.find((event) => event.type === "job_failed")?.errorCode, "INVALID_WORKER_RESPONSE");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
