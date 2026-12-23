import { createHash } from "node:crypto";
import type { FlowDraft, FlowDraftNode, FlowNodeKind } from "./flow-draft";

export const DEMO_TENANT_ID = "DEMO_ISOLADA";
export const DEMO_RUN_MAX_BYTES = 4096;
export const DEMO_RUN_PAGE_SIZE = 20;
export const DEMO_RUN_RETENTION = 200;

export type DemoScenario = "success" | "extract_error" | "mapping_error" | "procedure_error" | "gateway_error";
export type DemoNodeStatus = "success" | "failed" | "skipped";
export type DemoRunNode = {
  nodeId: string;
  kind: FlowNodeKind;
  label: string;
  status: DemoNodeStatus;
  startOffsetMs: number;
  durationMs: number;
  recordsIn: number;
  recordsOut: number;
  errorCode?: "SIMULATED_EXTRACT_ERROR" | "SIMULATED_MAPPING_ERROR" | "SIMULATED_PROCEDURE_ERROR" | "SIMULATED_GATEWAY_ERROR";
};
export type DemoRun = {
  schemaVersion: 1;
  id: string;
  tenantId: typeof DEMO_TENANT_ID;
  source: "demo_simulation";
  flowId: string;
  flowRevision: number;
  flowName: string;
  scenario: DemoScenario;
  status: "success" | "failed";
  createdAt: string;
  startedAt: string;
  endedAt: string;
  totalDurationMs: number;
  recordsRead: number;
  recordsWritten: number;
  nodes: DemoRunNode[];
};
export type DemoRunSummary = Pick<DemoRun, "id" | "flowId" | "flowRevision" | "flowName" | "scenario" | "status" | "startedAt" | "endedAt" | "totalDurationMs">;

export class DemoSimulationError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const idPattern = /^[A-Za-z0-9_-]{1,64}$/;
const keyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const scenarioKinds: Record<Exclude<DemoScenario, "success">, FlowNodeKind> = {
  extract_error: "job",
  mapping_error: "mapping",
  procedure_error: "dw",
  gateway_error: "gateway",
};
const scenarioCodes: Record<Exclude<DemoScenario, "success">, DemoRunNode["errorCode"]> = {
  extract_error: "SIMULATED_EXTRACT_ERROR",
  mapping_error: "SIMULATED_MAPPING_ERROR",
  procedure_error: "SIMULATED_PROCEDURE_ERROR",
  gateway_error: "SIMULATED_GATEWAY_ERROR",
};

export function parseDemoRunInput(value: unknown): { tenantId: typeof DEMO_TENANT_ID; flowId: string; scenario: DemoScenario } {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DemoSimulationError(400, "Pedido de simulação inválido.");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !["tenantId", "flowId", "scenario"].includes(key))) throw new DemoSimulationError(400, "Pedido contém campos não permitidos.");
  if (input.tenantId !== DEMO_TENANT_ID) throw new DemoSimulationError(403, "Simulação permitida apenas no tenant de demonstração.");
  if (typeof input.flowId !== "string" || !idPattern.test(input.flowId)) throw new DemoSimulationError(400, "Flow inválido.");
  if (typeof input.scenario !== "string" || !["success", ...Object.keys(scenarioKinds)].includes(input.scenario)) throw new DemoSimulationError(400, "Cenário inválido.");
  return { tenantId: DEMO_TENANT_ID, flowId: input.flowId, scenario: input.scenario as DemoScenario };
}

export function parseDemoRunId(value: unknown): string {
  if (typeof value !== "string" || !/^demo-[a-f0-9]{40}$/.test(value)) throw new DemoSimulationError(400, "Execução inválida.");
  return value;
}

export function parseDemoFlowId(value: unknown): string {
  if (typeof value !== "string" || !idPattern.test(value)) throw new DemoSimulationError(400, "Flow inválido.");
  return value;
}

export function parseDemoIdempotencyKey(value: string | null): string {
  if (!value) throw new DemoSimulationError(428, "Idempotency-Key é obrigatório.");
  if (!keyPattern.test(value)) throw new DemoSimulationError(400, "Idempotency-Key inválido.");
  return value.toLowerCase();
}

export async function readDemoRunJson(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new DemoSimulationError(415, "Content-Type deve ser application/json.");
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > DEMO_RUN_MAX_BYTES) throw new DemoSimulationError(413, "Pedido de simulação muito grande.");
  const reader = request.body?.getReader();
  if (!reader) throw new DemoSimulationError(400, "Corpo vazio.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > DEMO_RUN_MAX_BYTES) {
      await reader.cancel();
      throw new DemoSimulationError(413, "Pedido de simulação muito grande.");
    }
    chunks.push(value);
  }
  if (!size) throw new DemoSimulationError(400, "Corpo vazio.");
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new DemoSimulationError(400, "JSON inválido."); }
}

export function demoRunIdentity(actorUid: string, key: string): string {
  return "demo-" + createHash("sha256").update(`${DEMO_TENANT_ID}\0${actorUid}\0${key}`).digest("hex").slice(0, 40);
}

export function demoRequestFingerprint(input: ReturnType<typeof parseDemoRunInput>): string {
  return createHash("sha256").update(`${input.tenantId}\0${input.flowId}\0${input.scenario}`).digest("hex");
}

function stableNumber(...parts: string[]): number {
  const digest = createHash("sha256").update(parts.join("\0")).digest();
  return digest.readUInt32BE(0);
}

function topologicalNodes(flow: FlowDraft): FlowDraftNode[] {
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const incoming = new Map(flow.nodes.map((node) => [node.id, 0]));
  const outgoing = new Map(flow.nodes.map((node) => [node.id, [] as string[]]));
  const neighbors = new Map(flow.nodes.map((node) => [node.id, [] as string[]]));
  for (const edge of flow.edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) throw new DemoSimulationError(422, "Flow contém ligação inválida.");
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
    outgoing.get(edge.source)!.push(edge.target);
    neighbors.get(edge.source)!.push(edge.target);
    neighbors.get(edge.target)!.push(edge.source);
  }
  const connected = new Set<string>();
  const pending = [flow.nodes[0].id];
  while (pending.length) {
    const id = pending.pop()!;
    if (connected.has(id)) continue;
    connected.add(id);
    pending.push(...neighbors.get(id)!);
  }
  if (connected.size !== flow.nodes.length) throw new DemoSimulationError(422, "Conecte todas as etapas antes de simular.");
  const queued = flow.nodes.filter((node) => incoming.get(node.id) === 0);
  const ordered: FlowDraftNode[] = [];
  while (queued.length) {
    const node = queued.shift()!;
    ordered.push(node);
    for (const target of outgoing.get(node.id) ?? []) {
      const remaining = (incoming.get(target) ?? 0) - 1;
      incoming.set(target, remaining);
      if (remaining === 0) queued.push(byId.get(target)!);
    }
  }
  if (ordered.length !== flow.nodes.length) throw new DemoSimulationError(422, "Flow contém ciclo.");
  return ordered;
}

export function simulateDemoFlow(flow: FlowDraft, scenario: DemoScenario, id: string, startedAt: string): DemoRun {
  if (flow.tenantId !== DEMO_TENANT_ID || !flow.nodes.length) throw new DemoSimulationError(422, "Salve um flow de demonstração com etapas antes de simular.");
  const nodes = topologicalNodes(flow);
  const failKind = scenario === "success" ? null : scenarioKinds[scenario];
  const failNode = failKind ? nodes.find((node) => node.kind === failKind) : undefined;
  if (failKind && !failNode) throw new DemoSimulationError(422, `O cenário ${scenario} exige uma etapa ${failKind} no flow.`);
  const predecessors = new Map(flow.nodes.map((node) => [node.id, [] as string[]]));
  flow.edges.forEach((edge) => predecessors.get(edge.target)?.push(edge.source));
  const results = new Map<string, DemoRunNode>();
  let recordsRead = 0;
  let totalDurationMs = 0;
  for (const node of nodes) {
    const upstream = (predecessors.get(node.id) ?? []).map((source) => results.get(source)!);
    const startOffsetMs = upstream.length ? Math.max(...upstream.map((item) => item.startOffsetMs + item.durationMs)) : 0;
    const blocked = upstream.some((item) => item.status !== "success");
    const status: DemoNodeStatus = blocked ? "skipped" : node.id === failNode?.id ? "failed" : "success";
    const durationMs = blocked ? 0 : 150 + stableNumber(flow.id, String(flow.revision), node.id, scenario) % 1050;
    const baseRecords = 100 + stableNumber(flow.id, String(flow.revision), node.id, "records") % 901;
    const recordsIn = blocked || node.kind === "schedule" || node.kind === "gateway" || node.kind === "alert" ? 0 : upstream.find((item) => item.recordsOut > 0)?.recordsOut ?? baseRecords;
    const recordsOut = status !== "success" || node.kind === "schedule" || node.kind === "gateway" || node.kind === "alert" ? 0 : node.kind === "mapping" ? Math.max(0, recordsIn - recordsIn % 13) : recordsIn;
    if (node.kind === "job" && status === "success") recordsRead += recordsOut;
    const result: DemoRunNode = { nodeId: node.id, kind: node.kind, label: node.label, status, startOffsetMs, durationMs, recordsIn, recordsOut };
    if (status === "failed" && scenario !== "success") result.errorCode = scenarioCodes[scenario];
    results.set(node.id, result);
    totalDurationMs = Math.max(totalDurationMs, startOffsetMs + durationMs);
  }
  const startTime = Date.parse(startedAt);
  if (!Number.isFinite(startTime)) throw new DemoSimulationError(400, "Horário de simulação inválido.");
  const finalWriteKind: FlowNodeKind = nodes.some((node) => node.kind === "dw") ? "dw" : "stg";
  const recordsWritten = [...results.values()].filter((node) => node.kind === finalWriteKind && node.status === "success")
    .reduce((total, node) => total + node.recordsOut, 0);
  return {
    schemaVersion: 1, id, tenantId: DEMO_TENANT_ID, source: "demo_simulation",
    flowId: flow.id, flowRevision: flow.revision, flowName: flow.name, scenario,
    status: [...results.values()].some((node) => node.status === "failed") ? "failed" : "success", createdAt: startedAt, startedAt,
    endedAt: new Date(startTime + totalDurationMs).toISOString(), totalDurationMs,
    recordsRead, recordsWritten, nodes: nodes.map((node) => results.get(node.id)!),
  };
}

export function summarizeDemoRun(run: DemoRun): DemoRunSummary {
  const { id, flowId, flowRevision, flowName, scenario, status, startedAt, endedAt, totalDurationMs } = run;
  return { id, flowId, flowRevision, flowName, scenario, status, startedAt, endedAt, totalDurationMs };
}
