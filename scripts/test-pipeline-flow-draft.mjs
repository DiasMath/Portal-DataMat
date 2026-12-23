import assert from "node:assert/strict";
import test from "node:test";
import { flowDraftTenants, isFlowDraftTenantAllowed, normalizeFlowDraft, FLOW_DRAFT_MAX_NODES } from "../src/lib/pipelines/flow-draft.ts";
import { FlowRequestError, assertFlowRevision, assertFlowSameOrigin, expectedFlowRevision, flowEtag, readFlowJson, FLOW_DRAFT_MAX_BYTES } from "../src/lib/pipelines/flow-http.ts";

function sample() {
  return {
    tenantId: "DEMO_ISOLADA", name: "Carga diária de pedidos",
    nodes: [
      { id: "schedule", kind: "schedule", label: "Agenda diária", position: { x: 0, y: 0 }, config: { mode: "daily", time: "02:30", timezone: "America/Sao_Paulo" }, mappings: [] },
      { id: "source", kind: "source", label: "API de pedidos", position: { x: 170, y: 0 }, config: { type: "api", connection: "Conexao Pedidos", object: "/pedidos" }, mappings: [] },
      { id: "job", kind: "job", label: "Extrair pedidos", position: { x: 340, y: 0 }, config: { mode: "extract_load", source: "API de pedidos" }, mappings: [] },
    ],
    edges: [
      { id: "e1", source: "schedule", target: "source" },
      { id: "e2", source: "source", target: "job" },
    ],
  };
}

test("normaliza um flow agendado e isola o tenant de rascunho", () => {
  const flow = normalizeFlowDraft(sample());
  assert.equal(flow.nodes[0].config.timezone, "America/Sao_Paulo");
  assert.deepEqual(flow.edges.map((edge) => edge.target), ["source", "job"]);
  assert.equal(isFlowDraftTenantAllowed("DEMO_ISOLADA", ""), true);
  assert.equal(isFlowDraftTenantAllowed("CLIENTE_REAL", ""), false);
  assert.equal(isFlowDraftTenantAllowed("CLIENTE_REAL", "CLIENTE_REAL"), true);
});

test("referência do job local permanece estável quando o título do nó muda", () => {
  const flow = sample();
  flow.nodes[2].label = "Pedidos · monitoramento";
  flow.nodes[2].config.jobRef = "Carga STG Pedidos";
  assert.equal(normalizeFlowDraft(flow).nodes[2].config.jobRef, "Carga STG Pedidos");
  const invalid = sample();
  invalid.nodes[2].config.jobRef = "https://api.example.com";
  assert.throws(() => normalizeFlowDraft(invalid), /referência interna/);
});

test("aceita Google Sheets como fonte observada sem credenciais no flow", () => {
  const flow = sample();
  flow.nodes[1].config = { type: "google_sheets", connection: "GOOGLE_AUTH_CONFIG", object: "Metas Vendedor" };
  assert.equal(normalizeFlowDraft(flow).nodes[1].config.type, "google_sheets");
});

test("lista apenas tenants de rascunho habilitados e deduplicados", () => {
  assert.deepEqual(flowDraftTenants("LOJAJUNTOS,DEMO_ISOLADA,CLIENTE_2,LOJAJUNTOS,bad/path"), ["DEMO_ISOLADA", "CLIENTE_2", "LOJAJUNTOS"]);
  assert.deepEqual(flowDraftTenants(""), ["DEMO_ISOLADA"]);
  assert.equal(isFlowDraftTenantAllowed("LOJAJUNTOS", "LOJAJUNTOS"), true);
  assert.equal(isFlowDraftTenantAllowed("bad/path", "bad/path"), false);
});

test("permite agenda manual sem horário, mas rejeita horário e fuso inválidos", () => {
  const manual = sample();
  manual.nodes[0].config = { mode: "manual", time: "", timezone: "America/Sao_Paulo" };
  assert.equal(normalizeFlowDraft(manual).nodes[0].config.time, "");
  const invalidTime = sample();
  invalidTime.nodes[0].config.time = "25:61";
  assert.throws(() => normalizeFlowDraft(invalidTime), /Horário/);
  const invalidZone = sample();
  invalidZone.nodes[0].config.timezone = "America/Inexistente";
  assert.throws(() => normalizeFlowDraft(invalidZone), /IANA/);
});

test("não persiste URL, token nem chaves de configuração desconhecidas", () => {
  const url = sample();
  url.nodes[1].config.connection = "https://api.example.com";
  assert.throws(() => normalizeFlowDraft(url), /referência interna/);
  const token = sample();
  token.nodes[1].config.connection = "Bearer token";
  assert.throws(() => normalizeFlowDraft(token), /referência interna/);
  const secretField = sample();
  secretField.nodes[1].config.apiKey = "qualquer coisa";
  assert.throws(() => normalizeFlowDraft(secretField), /campos não permitidos/);
});

test("rejeita ciclos, IDs duplicados e ligações com nó inexistente", () => {
  const cycle = sample();
  cycle.edges.push({ id: "e3", source: "job", target: "schedule" });
  assert.throws(() => normalizeFlowDraft(cycle), /ordem do pipeline|ciclos/);
  const duplicate = sample();
  duplicate.nodes[2].id = "source";
  assert.throws(() => normalizeFlowDraft(duplicate), /duplicados/);
  const dangling = sample();
  dangling.edges[1].target = "missing";
  assert.throws(() => normalizeFlowDraft(dangling), /inexistente/);
});

test("limita o tamanho do grafo e mapping", () => {
  const huge = sample();
  huge.nodes = Array.from({ length: FLOW_DRAFT_MAX_NODES + 1 }, (_, index) => ({ ...huge.nodes[2], id: `node-${index}` }));
  huge.edges = [];
  assert.throws(() => normalizeFlowDraft(huge), /Quantidade de etapas/);
  const mapping = sample();
  mapping.nodes.push({ id: "mapping", kind: "mapping", label: "Campos", position: { x: 510, y: 0 }, config: {}, mappings: [{ source: "id", target: "ID" }, { source: "numero", target: "id" }] });
  assert.throws(() => normalizeFlowDraft(mapping), /duplicado/);
});

test("ETag protege contra sobrescrita concorrente", () => {
  assert.equal(flowEtag(2), '"rev-2"');
  assert.equal(expectedFlowRevision('"rev-2"'), 2);
  assert.throws(() => expectedFlowRevision(null), (error) => error instanceof FlowRequestError && error.status === 428);
  assert.throws(() => assertFlowRevision(1, 2), (error) => error instanceof FlowRequestError && error.status === 409 && error.currentRevision === 2);
  assert.doesNotThrow(() => assertFlowRevision(2, 2));
});

test("limita corpo HTTP e exige JSON antes de salvar", async () => {
  const good = new Request("http://localhost/flows", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sample()) });
  assert.equal((await readFlowJson(good)).tenantId, "DEMO_ISOLADA");
  const wrongType = new Request("http://localhost/flows", { method: "POST", headers: { "content-type": "text/plain" }, body: "x" });
  await assert.rejects(() => readFlowJson(wrongType), (error) => error instanceof FlowRequestError && error.status === 415);
  const malformed = new Request("http://localhost/flows", { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
  await assert.rejects(() => readFlowJson(malformed), (error) => error instanceof FlowRequestError && error.status === 400);
  const oversize = new Request("http://localhost/flows", { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(FLOW_DRAFT_MAX_BYTES + 1) });
  await assert.rejects(() => readFlowJson(oversize), (error) => error instanceof FlowRequestError && error.status === 413);
});

test("escrita do flow exige origem do próprio Portal", () => {
  const own = new Request("https://bi.datamat.com.br/api/pipelines/flows", { headers: { origin: "https://bi.datamat.com.br", "sec-fetch-site": "same-origin" } });
  assert.doesNotThrow(() => assertFlowSameOrigin(own));
  const local = new Request("http://0.0.0.0:3200/api/pipelines/flows", { headers: { host: "localhost:3200", origin: "http://localhost:3200", "sec-fetch-site": "same-origin" } });
  assert.doesNotThrow(() => assertFlowSameOrigin(local));
  const cross = new Request("https://bi.datamat.com.br/api/pipelines/flows", { headers: { origin: "https://outro.example", "sec-fetch-site": "cross-site" } });
  assert.throws(() => assertFlowSameOrigin(cross), (error) => error instanceof FlowRequestError && error.status === 403);
  const missing = new Request("https://bi.datamat.com.br/api/pipelines/flows");
  assert.throws(() => assertFlowSameOrigin(missing), (error) => error instanceof FlowRequestError && error.status === 403);
});
