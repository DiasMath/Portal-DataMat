import assert from "node:assert/strict";
import test from "node:test";
import { normalizeFlowDraft } from "../src/lib/pipelines/flow-draft.ts";
import {
  DEMO_TENANT_ID, DemoSimulationError, demoRequestFingerprint, demoRunIdentity,
  parseDemoIdempotencyKey, parseDemoRunInput, readDemoRunJson, simulateDemoFlow,
} from "../src/lib/pipelines/demo-simulation.ts";

function draft() {
  const kinds = ["schedule", "source", "job", "mapping", "stg", "dw", "gateway", "alert"];
  const configs = [
    { mode: "manual", time: "", timezone: "America/Sao_Paulo" },
    { type: "api", connection: "Conexao demo", object: "/pedidos" },
    { mode: "extract_load", source: "Pedidos" },
    {}, { table: "stg_pedidos", writeMode: "upsert" },
    { table: "dw_pedidos", procedure: "sp_pedidos" },
    { dataset: "Relatorio demo", refreshMode: "after_flow" },
    { channel: "telegram", recipient: "Operador demo" },
  ];
  const input = normalizeFlowDraft({
    tenantId: DEMO_TENANT_ID, name: "Carga demo completa",
    nodes: kinds.map((kind, index) => ({
      id: kind, kind, label: kind, position: { x: index * 100, y: 0 },
      config: configs[index], mappings: kind === "mapping" ? [{ source: "id", target: "pedido_id" }] : [],
    })),
    edges: [
      ...kinds.slice(1, -1).map((target, index) => ({ id: `edge-${index}`, source: kinds[index], target })),
      { id: "edge-alert", source: "gateway", target: "alert" },
    ],
  });
  return { ...input, schemaVersion: 1, id: "demo-flow", revision: 2, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
}

test("a mesma revisão e cenário geram métricas e timeline sintéticas determinísticas", () => {
  const flow = draft();
  const start = "2026-01-02T03:00:00.000Z";
  const first = simulateDemoFlow(flow, "success", "demo-" + "a".repeat(40), start);
  const second = simulateDemoFlow(flow, "success", "demo-" + "a".repeat(40), start);
  assert.deepEqual(first, second);
  assert.equal(first.status, "success");
  assert.equal(first.source, "demo_simulation");
  assert.equal(first.nodes.length, 8);
  assert.ok(first.recordsRead > 0);
  assert.ok(first.recordsWritten > 0);
  assert.equal(first.recordsWritten, first.nodes.find((node) => node.nodeId === "dw").recordsOut);
  assert.notEqual(first.recordsWritten, first.nodes.find((node) => node.nodeId === "stg").recordsOut + first.nodes.find((node) => node.nodeId === "dw").recordsOut);
  assert.equal(Date.parse(first.endedAt) - Date.parse(first.startedAt), first.totalDurationMs);
  assert.ok(first.nodes.find((node) => node.nodeId === "mapping").startOffsetMs >= first.nodes.find((node) => node.nodeId === "job").durationMs);
});

test("falha de extração bloqueia descendentes mas não ramo paralelo", () => {
  const flow = draft();
  flow.nodes.push({ ...flow.nodes.find((node) => node.id === "source"), id: "source2", label: "Fonte paralela" });
  flow.nodes.push({ ...flow.nodes.find((node) => node.id === "job"), id: "job2", label: "Job paralelo" });
  flow.edges.push({ id: "parallel1", source: "schedule", target: "source2" }, { id: "parallel2", source: "source2", target: "job2" });
  const run = simulateDemoFlow(flow, "extract_error", "demo-" + "b".repeat(40), "2026-01-02T03:00:00.000Z");
  assert.equal(run.status, "failed");
  assert.equal(run.nodes.find((node) => node.nodeId === "job").errorCode, "SIMULATED_EXTRACT_ERROR");
  assert.equal(run.nodes.find((node) => node.nodeId === "mapping").status, "skipped");
  assert.equal(run.nodes.find((node) => node.nodeId === "stg").recordsOut, 0);
  assert.equal(run.nodes.find((node) => node.nodeId === "job2").status, "success");
  assert.equal(run.recordsWritten, 0);
});

test("falha de gateway não apaga ETL anterior e cenário exige etapa compatível", () => {
  const run = simulateDemoFlow(draft(), "gateway_error", "demo-" + "c".repeat(40), "2026-01-02T03:00:00.000Z");
  assert.equal(run.nodes.find((node) => node.nodeId === "dw").status, "success");
  assert.equal(run.nodes.find((node) => node.nodeId === "gateway").status, "failed");
  assert.ok(run.recordsWritten > 0);
  const noGateway = { ...draft(), nodes: draft().nodes.filter((node) => node.kind !== "gateway"), edges: draft().edges.filter((edge) => edge.target !== "gateway") };
  assert.throws(() => simulateDemoFlow(noGateway, "gateway_error", "demo-" + "d".repeat(40), "2026-01-02T03:00:00.000Z"), (error) => error instanceof DemoSimulationError && error.status === 422);
});

test("recusa grupos desconectados e não escreve STG e DW duas vezes", () => {
  const flow = draft();
  const disconnected = { ...flow, edges: flow.edges.filter((edge) => edge.target !== "alert") };
  assert.throws(() => simulateDemoFlow(disconnected, "success", "demo-" + "e".repeat(40), "2026-01-02T03:00:00.000Z"), /Conecte todas/);
  const withoutDw = { ...flow, nodes: flow.nodes.filter((node) => !["dw", "gateway", "alert"].includes(node.id)), edges: flow.edges.filter((edge) => !["dw", "gateway", "alert"].includes(edge.source) && !["dw", "gateway", "alert"].includes(edge.target)) };
  const run = simulateDemoFlow(withoutDw, "success", "demo-" + "f".repeat(40), "2026-01-02T03:00:00.000Z");
  assert.equal(run.recordsWritten, run.nodes.find((node) => node.nodeId === "stg").recordsOut);
});

test("save rejeita direção invertida e predecessores ausentes; aceita ramos paralelos", () => {
  const flow = draft();
  const normalize = (value) => normalizeFlowDraft({ tenantId: value.tenantId, name: value.name, nodes: value.nodes, edges: value.edges });
  const reversed = { ...flow, edges: [{ id: "bad", source: "job", target: "source" }, ...flow.edges.slice(1)] };
  assert.throws(() => normalize(reversed), /ordem do pipeline/);
  const join = { ...flow, edges: [...flow.edges, { id: "bad-join", source: "mapping", target: "job" }] };
  assert.throws(() => normalize(join), /ordem do pipeline/);
  const orphanJob = { ...flow, edges: flow.edges.filter((edge) => edge.target !== "job") };
  assert.throws(() => normalize(orphanJob), /Conecte a etapa/);
  const disconnected = { ...flow, edges: flow.edges.filter((edge) => edge.target !== "alert") };
  assert.throws(() => normalize(disconnected), /Conecte a etapa|Conecte todas/);
  const parallel = { ...flow, nodes: [...flow.nodes, { ...flow.nodes.find((node) => node.id === "source"), id: "source2" }, { ...flow.nodes.find((node) => node.id === "job"), id: "job2" }], edges: [...flow.edges, { id: "parallel1", source: "schedule", target: "source2" }, { id: "parallel2", source: "source2", target: "job2" }] };
  assert.equal(normalize(parallel).nodes.length, flow.nodes.length + 2);
});

test("somente tenant demo e payload fechado; chave repetida fica vinculada ao pedido", () => {
  const input = parseDemoRunInput({ tenantId: DEMO_TENANT_ID, flowId: "demo-flow", scenario: "success" });
  assert.equal(input.scenario, "success");
  assert.throws(() => parseDemoRunInput({ ...input, tenantId: "LOJAJUNTOS" }), (error) => error instanceof DemoSimulationError && error.status === 403);
  assert.throws(() => parseDemoRunInput({ ...input, path: "D:\\DATAMAT\\_PY" }), /campos não permitidos/);
  const key = "ba1b1500-7c0a-4c0a-8c0a-123456789abc";
  assert.equal(parseDemoIdempotencyKey(key), key);
  assert.equal(demoRunIdentity("operator-1", key), demoRunIdentity("operator-1", key));
  assert.notEqual(demoRunIdentity("operator-1", key), demoRunIdentity("operator-2", key));
  assert.notEqual(demoRequestFingerprint(input), demoRequestFingerprint({ ...input, scenario: "gateway_error" }));
  assert.throws(() => parseDemoIdempotencyKey(null), (error) => error instanceof DemoSimulationError && error.status === 428);
});

test("body é JSON limitado antes de qualquer acesso ao Firestore", async () => {
  const good = new Request("http://localhost/demo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tenantId: DEMO_TENANT_ID, flowId: "demo-flow", scenario: "success" }) });
  assert.equal((await readDemoRunJson(good)).scenario, "success");
  const wrong = new Request("http://localhost/demo", { method: "POST", headers: { "content-type": "text/plain" }, body: "x" });
  await assert.rejects(() => readDemoRunJson(wrong), (error) => error instanceof DemoSimulationError && error.status === 415);
  const big = new Request("http://localhost/demo", { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(5000) });
  await assert.rejects(() => readDemoRunJson(big), (error) => error instanceof DemoSimulationError && error.status === 413);
});
