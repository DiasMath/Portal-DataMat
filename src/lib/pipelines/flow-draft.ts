export const FLOW_DRAFT_MAX_NODES = 100;
export const FLOW_DRAFT_MAX_EDGES = 200;
export const FLOW_DRAFT_MAX_MAPPINGS = 80;
export const FLOW_DRAFT_MAX_FLOWS = 50;

export type FlowNodeKind = "schedule" | "source" | "job" | "mapping" | "stg" | "dw" | "gateway" | "alert";
export type FlowDraftNode = {
  id: string;
  kind: FlowNodeKind;
  label: string;
  position: { x: number; y: number };
  config: Record<string, string>;
  mappings: Array<{ source: string; target: string }>;
};
export type FlowDraftEdge = { id: string; source: string; target: string };
export type FlowDraftInput = {
  tenantId: string;
  name: string;
  nodes: FlowDraftNode[];
  edges: FlowDraftEdge[];
};
export type FlowDraft = FlowDraftInput & {
  schemaVersion: 1;
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export class FlowDraftValidationError extends Error {}

const idPattern = /^[A-Za-z0-9_-]{1,64}$/;
const referencePattern = /^[\p{L}\p{N} _./-]+$/u;
const kinds = new Set<FlowNodeKind>(["schedule", "source", "job", "mapping", "stg", "dw", "gateway", "alert"]);
export const flowSuccessors: Record<FlowNodeKind, readonly FlowNodeKind[]> = {
  schedule: ["source"], source: ["job"], job: ["mapping", "stg", "dw"],
  mapping: ["stg"], stg: ["dw", "gateway", "alert"],
  dw: ["gateway", "alert"], gateway: ["alert"], alert: [],
};
const configFields: Record<FlowNodeKind, readonly string[]> = {
  schedule: ["mode", "time", "timezone"],
  source: ["type", "connection", "object"],
  job: ["mode", "source", "jobRef"],
  mapping: [],
  stg: ["table", "writeMode"],
  dw: ["table", "procedure"],
  gateway: ["dataset", "refreshMode"],
  alert: ["channel", "recipient"],
};

function fail(message: string): never { throw new FlowDraftValidationError(message); }
function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${label} inválido.`);
  return value as Record<string, unknown>;
}
function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], label: string) {
  if (Object.keys(value).some((key) => !allowed.includes(key))) fail(`${label} contém campos não permitidos.`);
}
function text(value: unknown, label: string, max: number, required = true): string {
  if (typeof value !== "string") fail(`${label} inválido.`);
  const trimmed = value.trim();
  if ((required && !trimmed) || trimmed.length > max || /[\u0000-\u001f\u007f]/u.test(trimmed)) fail(`${label} inválido.`);
  return trimmed;
}
function identifier(value: unknown, label: string): string {
  const result = text(value, label, 64);
  if (!idPattern.test(result)) fail(`${label} inválido.`);
  return result;
}
function reference(value: unknown, label: string, required = true): string {
  const result = text(value, label, 120, required);
  if (result && (!referencePattern.test(result) || result.includes("//") || /\b(?:bearer|token|secret|password|apikey|api_key)\b/iu.test(result))) {
    fail(`${label} deve ser uma referência interna, sem URL ou credencial.`);
  }
  return result;
}
function oneOf(value: unknown, label: string, allowed: readonly string[]): string {
  if (typeof value !== "string" || !allowed.includes(value)) fail(`${label} inválido.`);
  return value;
}
function position(value: unknown): { x: number; y: number } {
  const input = record(value, "Posição");
  onlyKeys(input, ["x", "y"], "Posição");
  const x = input.x;
  const y = input.y;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 100_000 || Math.abs(y) > 100_000) fail("Posição inválida.");
  return { x, y };
}

function normalizeConfig(kind: FlowNodeKind, value: unknown): Record<string, string> {
  const input = record(value, "Configuração");
  onlyKeys(input, configFields[kind], "Configuração");
  switch (kind) {
    case "schedule": {
      const mode = oneOf(input.mode, "Modo da agenda", ["manual", "daily"]);
      const time = text(input.time, "Horário", 5, mode === "daily");
      if (time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) fail("Horário deve seguir HH:mm.");
      const timezone = text(input.timezone, "Fuso horário", 64);
      try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); }
      catch { fail("Fuso horário IANA inválido."); }
      return { mode, time, timezone };
    }
    case "source": return {
      type: oneOf(input.type, "Tipo da fonte", ["api", "database", "file", "google_sheets", "google_drive"]),
      connection: reference(input.connection, "Conexão"),
      object: reference(input.object, "Objeto da fonte"),
    };
    case "job": {
      const jobRef = input.jobRef === undefined ? "" : reference(input.jobRef, "Job local", false);
      return {
        mode: oneOf(input.mode, "Modo do job", ["extract_load", "extract_only", "procedure_only", "export_excel"]),
        source: reference(input.source, "Origem do job"),
        ...(jobRef ? { jobRef } : {}),
      };
    }
    case "mapping": return {};
    case "stg": return {
      table: reference(input.table, "Tabela STG"),
      writeMode: oneOf(input.writeMode, "Modo de gravação", ["upsert", "append", "replace"]),
    };
    case "dw": {
      const table = reference(input.table ?? "", "Tabela DW", false);
      const procedure = reference(input.procedure ?? "", "Procedure", false);
      if (!table && !procedure) fail("Informe tabela DW ou procedure.");
      return { table, procedure };
    }
    case "gateway": return {
      dataset: reference(input.dataset, "Dataset Power BI"),
      refreshMode: oneOf(input.refreshMode, "Modo de atualização", ["after_flow", "manual"]),
    };
    case "alert": return {
      channel: oneOf(input.channel, "Canal", ["telegram", "email"]),
      recipient: reference(input.recipient, "Destinatário"),
    };
  }
}

function normalizeNode(value: unknown): FlowDraftNode {
  const input = record(value, "Etapa");
  onlyKeys(input, ["id", "kind", "label", "position", "config", "mappings"], "Etapa");
  if (typeof input.kind !== "string" || !kinds.has(input.kind as FlowNodeKind)) fail("Tipo da etapa inválido.");
  const kind = input.kind as FlowNodeKind;
  if (!Array.isArray(input.mappings) || input.mappings.length > FLOW_DRAFT_MAX_MAPPINGS || (kind !== "mapping" && input.mappings.length !== 0)) fail("Mappings inválidos.");
  const targets = new Set<string>();
  const mappings = input.mappings.map((entry) => {
    const row = record(entry, "Campo do mapping");
    onlyKeys(row, ["source", "target"], "Campo do mapping");
    const source = reference(row.source, "Campo de origem");
    const target = reference(row.target, "Campo de destino");
    const canonical = target.toLocaleLowerCase("pt-BR");
    if (targets.has(canonical)) fail("Campo de destino duplicado.");
    targets.add(canonical);
    return { source, target };
  });
  if (kind === "mapping" && mappings.length === 0) fail("Mapping sem campos.");
  return {
    id: identifier(input.id, "ID da etapa"),
    kind,
    label: text(input.label, "Nome da etapa", 100),
    position: position(input.position),
    config: normalizeConfig(kind, input.config),
    mappings,
  };
}

function normalizeEdge(value: unknown): FlowDraftEdge {
  const input = record(value, "Ligação");
  onlyKeys(input, ["id", "source", "target"], "Ligação");
  return {
    id: identifier(input.id, "ID da ligação"),
    source: identifier(input.source, "Origem da ligação"),
    target: identifier(input.target, "Destino da ligação"),
  };
}

export function parseFlowTenantId(value: unknown): string {
  return identifier(value, "Tenant");
}

export function isFlowDraftTenantAllowed(tenantId: string, configured = process.env.PIPELINE_DRAFT_TENANTS ?? ""): boolean {
  return flowDraftTenants(configured).includes(tenantId);
}

export function flowDraftTenants(configured = process.env.PIPELINE_DRAFT_TENANTS ?? ""): string[] {
  return ["DEMO_ISOLADA", ...new Set(configured.split(",").map((item) => item.trim()).filter((item) => idPattern.test(item) && item !== "DEMO_ISOLADA"))].sort((left, right) => left === "DEMO_ISOLADA" ? -1 : right === "DEMO_ISOLADA" ? 1 : left.localeCompare(right));
}

export function normalizeFlowDraft(value: unknown): FlowDraftInput {
  const input = record(value, "Flow");
  onlyKeys(input, ["schemaVersion", "tenantId", "name", "nodes", "edges"], "Flow");
  if (input.schemaVersion !== undefined && input.schemaVersion !== 1) fail("Versão do flow inválida.");
  const tenantId = parseFlowTenantId(input.tenantId);
  const name = text(input.name, "Nome do flow", 100);
  if (name.length < 2) fail("Nome do flow muito curto.");
  if (!Array.isArray(input.nodes) || input.nodes.length > FLOW_DRAFT_MAX_NODES) fail("Quantidade de etapas inválida.");
  if (!Array.isArray(input.edges) || input.edges.length > FLOW_DRAFT_MAX_EDGES) fail("Quantidade de ligações inválida.");
  const nodes = input.nodes.map(normalizeNode);
  const edges = input.edges.map(normalizeEdge);
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edgeIds = new Set(edges.map((edge) => edge.id));
  if (nodeIds.size !== nodes.length || edgeIds.size !== edges.length) fail("IDs duplicados no flow.");
  const pairs = new Set<string>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  const neighbors = new Map(nodes.map((node) => [node.id, [] as string[]]));
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  for (const edge of edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target) || edge.source === edge.target) fail("Ligação aponta para etapa inexistente ou para si mesma.");
    const sourceKind = nodesById.get(edge.source)!.kind;
    const targetKind = nodesById.get(edge.target)!.kind;
    if (!flowSuccessors[sourceKind].includes(targetKind)) fail(`Ligação ${sourceKind} → ${targetKind} não segue a ordem do pipeline.`);
    const pair = `${edge.source}\u0000${edge.target}`;
    if (pairs.has(pair)) fail("Ligação duplicada.");
    pairs.add(pair);
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge.source]);
    neighbors.get(edge.source)!.push(edge.target);
    neighbors.get(edge.target)!.push(edge.source);
  }
  for (const node of nodes) {
    if (node.kind !== "schedule" && node.kind !== "source" && !incoming.has(node.id)) fail(`Conecte a etapa ${node.label} a uma etapa anterior.`);
  }
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const walk = (id: string) => {
    if (visiting.has(id)) fail("O flow não pode conter ciclos.");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const next of outgoing.get(id) ?? []) walk(next);
    visiting.delete(id);
    visited.add(id);
  };
  for (const node of nodes) walk(node.id);
  if (nodes.length) {
    const connected = new Set<string>();
    const pending = [nodes[0].id];
    while (pending.length) {
      const id = pending.pop()!;
      if (connected.has(id)) continue;
      connected.add(id);
      pending.push(...neighbors.get(id)!);
    }
    if (connected.size !== nodes.length) fail("Conecte todas as etapas antes de salvar o flow.");
  }
  return { tenantId, name, nodes, edges };
}
