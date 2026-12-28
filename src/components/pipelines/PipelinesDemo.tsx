"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, History, Pencil, Play, Plus, RefreshCcw, RotateCcw, Save, Trash2, X } from "lucide-react";
import {
  addEdge,
  Background,
  ConnectionLineType,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type NodeChangeset,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { etlLabel, formatDate, formatDuration, type DemoFlowView, type OverviewView } from "./model";
import { pipelineNodeTypes, type PipelineDraftNode } from "./PipelineCanvasNode";
import { PipelineEdgeInsertContext, pipelineEdgeTypes } from "./PipelineCanvasEdge";
import { PipelineNodeCatalog } from "./PipelineNodeCatalog";
import { PipelineJobPreview } from "./PipelineJobPreview";
import { PipelinesSheetsPreview } from "./PipelinesSheetsPreview";
import { PipelineNodeInspector, createDraftData, validateDraftData, type DraftKind, type DraftNodeData, type InspectorInventory } from "./PipelineNodeInspector";
import { PipelineSimulationContext, type SimulatedNodeState } from "./PipelineSimulationContext";
import { PipelineObservationContext } from "./PipelineObservationContext";
import { PipelineLocalRunContext, type LocalJobState } from "./PipelineLocalRunContext";
import { projectJobObservations } from "./flow-observation";
import { SimulationHistoryDialog, SimulationResultPanel, SimulationSetupDialog, type SimulatedRun, type SimulatedRunSummary, type SimulationScenario } from "./PipelineSimulationUI";
import { usePipelineTenant } from "./usePipelineTenant";

const edgeStyle = { stroke: "#8b929d", strokeWidth: 2.3 };
const demoTenantId = "DEMO_ISOLADA";
const allowedNext: Record<DraftKind, readonly DraftKind[]> = {
  schedule: ["source"],
  source: ["job"],
  job: ["mapping", "stg", "dw"],
  mapping: ["stg"],
  stg: ["dw", "gateway", "alert"],
  dw: ["gateway", "alert"],
  gateway: ["alert"],
  alert: [],
};

type FlowSummary = { id: string; tenantId: string; name: string; revision: number; updatedAt: string };
type StoredFlow = FlowSummary & {
  nodes: Array<{ id: string; kind: DraftKind; label: string; position: { x: number; y: number }; config: Record<string, string>; mappings: DraftNodeData["mappings"] }>;
  edges: Array<{ id: string; source: string; target: string }>;
};
type LocalRunView = { id: string; tenantId: string; target: { type: string; flowId?: string }; operation: string; state: string; events: Array<{ seq: number; type: string; jobName?: string }> };

function readError(value: unknown, fallback: string): string {
  if (value && typeof value === "object" && "error" in value && typeof value.error === "string") return value.error;
  return fallback;
}

function toStoredPayload(tenantId: string, name: string, nodes: PipelineDraftNode[], edges: Edge[]) {
  return {
    tenantId,
    name: name.trim(),
    nodes: nodes.map((node) => ({ id: node.id, kind: node.data.kind, label: node.data.label.trim(), position: node.position, config: node.data.config, mappings: node.data.mappings })),
    edges: edges.map((edge) => ({ id: edge.id, source: edge.source, target: edge.target })),
  };
}

function createEdge(source: string, target: string, id: string): Edge {
  return {
    id,
    source,
    target,
    type: "pipeline",
  };
}

function createsCycle(edges: Edge[], source: string, target: string): boolean {
  if (source === target) return true;
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
  const pending = [target];
  const seen = new Set<string>();
  while (pending.length) {
    const current = pending.pop()!;
    if (current === source) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    pending.push(...(outgoing.get(current) ?? []));
  }
  return false;
}

function canConnect(nodes: PipelineDraftNode[], source: string, target: string): boolean {
  const from = nodes.find((node) => node.id === source);
  const to = nodes.find((node) => node.id === target);
  return Boolean(from && to && allowedNext[from.data.kind].includes(to.data.kind));
}

function validateGraph(nodes: PipelineDraftNode[], edges: Edge[]): string | null {
  if (!nodes.length) return "Adicione pelo menos uma etapa.";
  for (const node of nodes) {
    const issue = validateDraftData(node.data)[0];
    if (issue) return node.data.label + ": " + issue;
  }
  const ids = new Set(nodes.map((node) => node.id));
  if (edges.some((edge) => !ids.has(edge.source) || !ids.has(edge.target))) return "Há uma ligação com etapa inexistente.";
  if (edges.some((edge) => !canConnect(nodes, edge.source, edge.target))) return "Há uma ligação fora da ordem operacional. Confira os tipos das etapas conectadas.";
  if (nodes.some((node) => node.data.kind !== "schedule" && node.data.kind !== "source" && !edges.some((edge) => edge.target === node.id))) return "Conecte cada etapa à sua origem operacional.";
  if (edges.some((edge) => edge.source === edge.target || createsCycle(edges.filter((item) => item.id !== edge.id), edge.source, edge.target))) {
    return "O flow contém um ciclo ou uma autoligação.";
  }
  const connected = new Set<string>();
  for (const edge of edges) { connected.add(edge.source); connected.add(edge.target); }
  if (nodes.length > 1 && nodes.some((node) => !connected.has(node.id))) return "Conecte todas as etapas do flow.";
  const reachable = new Set<string>();
  const pending = [nodes[0].id];
  while (pending.length) {
    const current = pending.pop()!;
    if (reachable.has(current)) continue;
    reachable.add(current);
    for (const edge of edges) {
      if (edge.source === current) pending.push(edge.target);
      if (edge.target === current) pending.push(edge.source);
    }
  }
  if (reachable.size !== nodes.length) return "O flow contém grupos de etapas desconectados.";
  return null;
}

function exampleData(kind: DraftKind, label: string): DraftNodeData {
  const data = createDraftData(kind);
  const config: Record<string, string> = { ...data.config };
  let mappings = data.mappings;
  if (kind === "source") { config.connection = "Conexão de exemplo"; config.object = "/pedidos"; }
  if (kind === "job") config.source = "API REST";
  if (kind === "mapping") mappings = [{ source: "id", target: "CodigoPedido" }, { source: "total", target: "ValorPedido" }];
  if (kind === "stg") config.table = "tbSTG_Pedidos";
  if (kind === "dw") config.procedure = "sp_atualizar_pedidos";
  if (kind === "gateway") config.dataset = "Dataset de exemplo";
  if (kind === "alert") config.recipient = "Canal de operação";
  return { ...data, label, config, mappings };
}

function EditorCanvas() {
  const router = useRouter();
  const [preferredTenantId, setPreferredTenantId] = usePipelineTenant();
  const [tenantId, setTenantId] = useState(demoTenantId);
  const [tenantOptions, setTenantOptions] = useState<string[]>([demoTenantId]);
  const [tenantListIssue, setTenantListIssue] = useState<string | null>(null);
  const [pendingTenant, setPendingTenant] = useState<string | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<PipelineDraftNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [flowName, setFlowName] = useState("Flow");
  const [flowId, setFlowId] = useState<string | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [flowList, setFlowList] = useState<FlowSummary[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<string | "new" | "reset" | null>(null);
  const [pendingNavigation, setPendingNavigation] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [panel, setPanel] = useState<"catalog" | null>(null);
  const [newDraft, setNewDraft] = useState<DraftNodeData | null>(null);
  const [editDraft, setEditDraft] = useState<DraftNodeData | null>(null);
  const [editIssue, setEditIssue] = useState<string | null>(null);
  const [editDiscardOpen, setEditDiscardOpen] = useState(false);
  const [editDeleteOpen, setEditDeleteOpen] = useState(false);
  const [modalIssue, setModalIssue] = useState<string | null>(null);
  const [insertEdgeId, setInsertEdgeId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [listReloadToken, setListReloadToken] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [simulationDialog, setSimulationDialog] = useState(false);
  const [simulationScenario, setSimulationScenario] = useState<SimulationScenario>("success");
  const [simulationBusy, setSimulationBusy] = useState(false);
  const [simulationIssue, setSimulationIssue] = useState<string | null>(null);
  const [simulationRun, setSimulationRun] = useState<SimulatedRun | null>(null);
  const [playbackTimeMs, setPlaybackTimeMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [simulationHistoryOpen, setSimulationHistoryOpen] = useState(false);
  const [simulationHistory, setSimulationHistory] = useState<SimulatedRunSummary[]>([]);
  const [simulationHistoryBusy, setSimulationHistoryBusy] = useState(false);
  const [simulationHistoryIssue, setSimulationHistoryIssue] = useState<string | null>(null);
  const [inventoryTenants, setInventoryTenants] = useState<string[]>([]);
  const [inventoryHints, setInventoryHints] = useState<InspectorInventory | null>(null);
  const [observedTenant, setObservedTenant] = useState<OverviewView["tenants"][number] | null>(null);
  const [observationLoading, setObservationLoading] = useState(false);
  const [observationIssue, setObservationIssue] = useState<string | null>(null);
  const [localRun, setLocalRun] = useState<LocalRunView | null>(null);
  const [localRunIssue, setLocalRunIssue] = useState<string | null>(null);
  const [observationReload, setObservationReload] = useState(0);
  const { getNodes, setViewport } = useReactFlow<PipelineDraftNode, Edge>();
  const nodesInitialized = useNodesInitialized();
  const canvasRef = useRef<HTMLDivElement>(null);
  const loadSequence = useRef(0);
  const editVersion = useRef(0);
  const savingNow = useRef(false);
  const blankFlow = useRef(false);
  const historySequence = useRef(0);
  const simulationSequence = useRef(0);
  const pendingSimulation = useRef<{ fingerprint: string; key: string } | null>(null);
  const observationRequest = useRef<AbortController | null>(null);
  const markDirty = useCallback(() => { editVersion.current += 1; setDirty(true); setSimulationRun(null); setPlaying(false); pendingSimulation.current = null; }, []);
  const onCanvasNodesChange = useCallback((changes: NodeChangeset<PipelineDraftNode>) => {
    onNodesChange(changes);
    // Keyboard nudges change positions without firing onNodeDragStop.
    if (changes.getByType("position").some((change) => change.position && !change.dragging)) markDirty();
  }, [onNodesChange, markDirty]);

  const availableKinds = useMemo(() => new Set(nodes.map((node) => node.data.kind)), [nodes]);
  const simulatedNodeStates = useMemo(() => {
    const states = new Map<string, SimulatedNodeState>();
    if (!simulationRun || simulationRun.flowRevision !== revision) return states;
    simulationRun.nodes.forEach((node) => {
      const end = node.startOffsetMs + node.durationMs;
      if (playbackTimeMs >= end) states.set(node.nodeId, node.status);
      else if (playing && playbackTimeMs >= node.startOffsetMs) states.set(node.nodeId, "running");
    });
    return states;
  }, [simulationRun, playbackTimeMs, playing, revision]);
  const currentObservedTenant = observedTenant?.id === tenantId ? observedTenant : null;
  const candidateRun = currentObservedTenant?.monitoringEnabled === false ? null : currentObservedTenant?.lastRun;
  const observedRun = candidateRun?.tenantId === tenantId && Array.isArray(candidateRun.jobs) ? candidateRun : null;
  const observedRunStartedAt = observedRun?.startedAt ?? null;
  const observedRunEndedAt = observedRun?.endedAt ?? null;
  const observedStartMs = observedRunStartedAt ? Date.parse(observedRunStartedAt) : NaN;
  const observedEndMs = observedRunEndedAt ? Date.parse(observedRunEndedAt) : NaN;
  const observedRunDuration = Number.isFinite(observedStartMs) && Number.isFinite(observedEndMs) && observedEndMs >= observedStartMs
    ? (observedEndMs - observedStartMs) / 1000 : null;
  const observedNodeStates = useMemo(() => projectJobObservations(nodes, observedRun, tenantId), [nodes, observedRun, tenantId]);
  const flowJobCount = nodes.filter((node) => node.data.kind === "job").length;
  const partialObservation = Boolean(observedRun && flowJobCount > 0 && observedNodeStates.size < flowJobCount);
  const finishedObservedJobs = [...observedNodeStates.values()].filter((item) => item.status === "success" || item.status === "failed").length;
  const observedJobProgress = flowJobCount > 0 ? Math.round(100 * finishedObservedJobs / flowJobCount) : 0;
  const operationMode = tenantId !== demoTenantId && !editing;

  useEffect(() => {
    setLocalRunIssue(null);
    if (!flowId || tenantId === demoTenantId) return;
    let runId: string | null = null;
    try { runId = window.sessionStorage.getItem(`pipeline-local-run:${tenantId}:${flowId}`); } catch { /* Armazenamento de sessão pode estar indisponível. */ }
    if (!runId) return;
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const response = await fetch(`/api/pipelines/local-extract/${encodeURIComponent(runId!)}?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) });
        if ((response.status === 404 || response.status === 403) && !controller.signal.aborted) {
          try { window.sessionStorage.removeItem(`pipeline-local-run:${tenantId}:${flowId}`); } catch { /* Sem armazenamento de sessão. */ }
          setLocalRun(null);
          setLocalRunIssue("O diário da leitura local não está mais disponível para este flow.");
          window.clearInterval(timer);
          return;
        }
        const payload: { run?: LocalRunView } = await response.json();
        if (response.ok && payload.run?.id === runId && payload.run.tenantId === tenantId && payload.run.target.flowId === flowId && payload.run.operation === "run" && !controller.signal.aborted) {
          setLocalRun(payload.run);
          setLocalRunIssue(null);
          if (payload.run.state !== "running") window.clearInterval(timer);
        } else if (!controller.signal.aborted) {
          setLocalRunIssue("Não foi possível confirmar o estado da leitura local. O diário pode ser aberto em Comandos manuais.");
        }
      } catch { if (!controller.signal.aborted) setLocalRunIssue("Não foi possível atualizar a leitura local. O estado exibido no canvas está pausado."); }
      finally { pending = false; }
    }
    const timer = window.setInterval(() => void load(), 2500);
    const onVisible = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", onVisible);
    void load();
    return () => { controller.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [tenantId, flowId]);

  const currentLocalRun = !localRunIssue && localRun?.tenantId === tenantId && localRun.target.flowId === flowId ? localRun : null;
  const localJobStates = useMemo(() => {
    const states = new Map<string, LocalJobState>();
    if (!currentLocalRun) return states;
    const jobNodes = nodes.filter((node) => node.data.kind === "job");
    const names = jobNodes.map((node) => (node.data.config.jobRef || node.data.label).trim());
    for (const node of jobNodes) {
      const name = (node.data.config.jobRef || node.data.label).trim();
      if (!name || names.filter((candidate) => candidate === name).length !== 1) continue;
      const events = currentLocalRun.events.filter((event) => event.jobName === name).sort((left, right) => left.seq - right.seq);
      const last = events.at(-1);
      if (last?.type === "job_started") states.set(node.id, "running");
      else if (last?.type === "job_finished") states.set(node.id, "finished");
      else if (last?.type === "job_failed") states.set(node.id, "failed");
    }
    return states;
  }, [currentLocalRun, nodes]);

  useEffect(() => {
    if (tenantId === demoTenantId) { setObservedTenant(null); setObservationIssue(null); setObservationLoading(false); return; }
    const controller = new AbortController();
    observationRequest.current = controller;
    async function loadObservation() {
      setObservationLoading(true);
      setObservationIssue(null);
      try {
        const response = await fetch("/api/pipelines/overview", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Não foi possível ler a última observação.");
        const payload: OverviewView = await response.json();
        if (!Array.isArray(payload.tenants)) throw new Error("Resposta inválida da observação.");
        if (!controller.signal.aborted) setObservedTenant(payload.tenants.find((item) => item.id === tenantId) ?? null);
      } catch {
        if (!controller.signal.aborted) setObservationIssue("Não foi possível atualizar a última observação.");
      } finally {
        if (observationRequest.current === controller) { observationRequest.current = null; setObservationLoading(false); }
      }
    }
    void loadObservation();
    return () => { controller.abort(); if (observationRequest.current === controller) observationRequest.current = null; };
  }, [tenantId, observationReload]);

  useEffect(() => {
    if (tenantId === demoTenantId || currentObservedTenant?.monitoringEnabled !== true) return;
    // Poll faster only while the latest log run has no end marker and the
    // observer is online. This is still log observation, not process liveness.
    const recentStart = observedRunStartedAt ? Date.parse(observedRunStartedAt) : NaN;
    const interval = currentObservedTenant.agentStatus === "online" && observedRunStartedAt && !observedRunEndedAt
      && Number.isFinite(recentStart) && Date.now() - recentStart < 6 * 60 * 60 * 1000 ? 5_000 : 30_000;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !observationRequest.current) setObservationReload((value) => value + 1);
    }, interval);
    const onVisible = () => { if (document.visibilityState === "visible" && !observationRequest.current) setObservationReload((value) => value + 1); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [tenantId, currentObservedTenant?.monitoringEnabled, currentObservedTenant?.agentStatus, observedRunStartedAt, observedRunEndedAt]);

  useEffect(() => {
    if (!simulationRun || !playing) return;
    const started = performance.now();
    const animationDuration = Math.min(7000, Math.max(2400, simulationRun.nodes.length * 180));
    const timer = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - started) / animationDuration);
      setPlaybackTimeMs(Math.round(simulationRun.totalDurationMs * progress));
      if (progress >= 1) { window.clearInterval(timer); setPlaying(false); }
    }, 80);
    return () => window.clearInterval(timer);
  }, [simulationRun, playing]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadTenants() {
      try {
        const response = await fetch("/api/pipelines/flows/tenants", { cache: "no-store", signal: controller.signal });
        const payload: { tenants?: string[]; error?: string } = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(payload.tenants)) throw new Error(payload.error || "Não foi possível listar os tenants de rascunho.");
        const allowed = [...new Set(payload.tenants.filter((id): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id)))];
        if (!allowed.includes(demoTenantId)) throw new Error("Tenant de demonstração não disponível.");
        if (!controller.signal.aborted) { setTenantOptions(allowed); setTenantListIssue(null); }
      } catch (cause) {
        if (!controller.signal.aborted) setTenantListIssue(cause instanceof Error ? cause.message : "Falha ao listar tenants.");
      }
    }
    void loadTenants();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function loadInventoryTenants() {
      try {
        const response = await fetch("/api/pipelines/inventory", { cache: "no-store", signal: controller.signal });
        const payload: { tenants?: string[] } = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(payload.tenants)) return;
        if (!controller.signal.aborted) setInventoryTenants(payload.tenants.filter((id): id is string => typeof id === "string"));
      } catch { /* Sugestões opcionais: o editor continua sem inventário. */ }
    }
    void loadInventoryTenants();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    setInventoryHints(null);
    if (tenantId === demoTenantId || !inventoryTenants.includes(tenantId)) return;
    const controller = new AbortController();
    async function loadHints() {
      try {
        const response = await fetch(`/api/pipelines/inventory?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        const payload: InspectorInventory = await response.json();
        if (!response.ok || payload.tenantId !== tenantId || !Array.isArray(payload.jobs) || !Array.isArray(payload.mappings)) return;
        if (!controller.signal.aborted) setInventoryHints(payload);
      } catch { /* Um inventário ausente não bloqueia o rascunho. */ }
    }
    void loadHints();
    return () => controller.abort();
  }, [tenantId, inventoryTenants]);

  const openFlow = useCallback(async (targetId: string | null) => {
    const sequence = ++loadSequence.current;
    historySequence.current += 1;
    simulationSequence.current += 1;
    pendingSimulation.current = null;
    setLoading(true);
    setError(null);
    setFeedback(null);
    setSimulationRun(null);
    setPlaying(false);
    setSimulationBusy(false);
    setSimulationDialog(false);
    setSimulationHistoryOpen(false);
    try {
      if (targetId) {
        const response = await fetch(`/api/pipelines/flows/${encodeURIComponent(targetId)}?tenantId=${tenantId}`, { cache: "no-store" });
        const payload: { flow?: StoredFlow; error?: string } = await response.json();
        if (!response.ok) throw new Error(readError(payload, `Não foi possível abrir o flow (HTTP ${response.status}).`));
        const flow = payload.flow;
        if (!flow || flow.tenantId !== tenantId || !Array.isArray(flow.nodes) || !Array.isArray(flow.edges)) throw new Error("Resposta inválida do flow salvo para este cliente.");
        if (sequence !== loadSequence.current) return;
        setFlowName(flow.name);
        setNodes(flow.nodes.map((node) => ({ id: node.id, type: "pipeline", position: node.position, data: { label: node.label, kind: node.kind, config: node.config, mappings: node.mappings } })));
        setEdges(flow.edges.map((edge) => createEdge(edge.source, edge.target, edge.id)));
        setFlowId(flow.id);
        setRevision(flow.revision);
        setFlowList((current) => current.map((entry) => entry.id === flow.id
          ? { id: flow.id, tenantId: flow.tenantId, name: flow.name, revision: flow.revision, updatedAt: flow.updatedAt }
          : entry));
        blankFlow.current = false;
      } else if (tenantId === demoTenantId) {
        const response = await fetch("/api/pipelines/demo", { cache: "no-store" });
        if (!response.ok) throw new Error(`Não foi possível carregar o modelo inicial (HTTP ${response.status}).`);
        const data: DemoFlowView = await response.json();
        if (data.mode !== "demo" || !data.flow || !Array.isArray(data.flow.nodes) || !Array.isArray(data.flow.edges)) throw new Error("Resposta inválida do modelo inicial.");
        if (sequence !== loadSequence.current) return;
        setFlowName(data.flow.name);
        setNodes(data.flow.nodes.map((item, index) => ({ id: item.id, type: "pipeline", position: { x: 85 + index * 170, y: 210 }, data: exampleData(item.kind, item.label) })));
        setEdges(data.flow.edges.map((item, index) => createEdge(item.source, item.target, "flow-edge-" + index)));
        setFlowId(null);
        setRevision(null);
        blankFlow.current = false;
      } else {
        if (sequence !== loadSequence.current) return;
        setFlowName("Novo flow");
        setNodes([]);
        setEdges([]);
        setFlowId(null);
        setRevision(null);
        blankFlow.current = true;
      }
      editVersion.current = 0;
      setDirty(false);
      setSelectedId(null);
      setSelectedEdgeId(null);
      setPanel(null);
      setNewDraft(null);
      setEditDraft(null);
      setConflict(false);
    } catch (cause) {
      if (sequence === loadSequence.current) setError(cause instanceof Error ? cause.message : "Falha ao carregar o flow.");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [setNodes, setEdges, tenantId]);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        const response = await fetch(`/api/pipelines/flows?tenantId=${tenantId}`, { cache: "no-store" });
        const payload: { flows?: FlowSummary[]; error?: string } = await response.json();
        if (!response.ok) throw new Error(readError(payload, `Não foi possível listar os flows (HTTP ${response.status}).`));
        if (!active) return;
        const summaries = Array.isArray(payload.flows) ? payload.flows.filter((flow) => flow.tenantId === tenantId) : [];
        setFlowList(summaries);
        await openFlow(summaries[0]?.id ?? null);
      } catch (cause) {
        if (active) { setError(cause instanceof Error ? cause.message : "Falha ao listar flows."); setLoading(false); }
      }
    }
    void initialize();
    return () => { active = false; loadSequence.current += 1; };
  }, [openFlow, listReloadToken, tenantId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !nodesInitialized || nodes.length === 0) return;
    let frame = 0;
    const refit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const measured = getNodes();
        if (!measured.length) return;
        const left = Math.min(...measured.map((node) => node.position.x));
        const top = Math.min(...measured.map((node) => node.position.y));
        const right = Math.max(...measured.map((node) => node.position.x + (node.measured?.width ?? 112)));
        const bottom = Math.max(...measured.map((node) => node.position.y + (node.measured?.height ?? 112)));
        const graphWidth = Math.max(1, right - left);
        const graphHeight = Math.max(1, bottom - top);
        const margin = 56;
        const zoom = Math.max(0.2, Math.min(1.15, (canvas.clientWidth - margin * 2) / graphWidth, (canvas.clientHeight - margin * 2) / graphHeight));
        const x = (canvas.clientWidth - graphWidth * zoom) / 2 - left * zoom;
        const y = (canvas.clientHeight - graphHeight * zoom) / 2 - top * zoom;
        void setViewport({ x, y, zoom }, { duration: 180 });
      });
    };
    const observer = new ResizeObserver(refit);
    observer.observe(canvas);
    refit();
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [getNodes, setViewport, nodesInitialized, nodes.length]);

  const onConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target) return;
    if (!canConnect(nodes, connection.source, connection.target)) { setFeedback({ ok: false, text: "Ligação recusada: estes tipos de etapa não seguem a ordem operacional." }); return; }
    if (edges.length >= 200) { setFeedback({ ok: false, text: "Limite de 200 ligações por flow." }); return; }
    if (createsCycle(edges, connection.source, connection.target)) {
      setFeedback({ ok: false, text: "Ligação recusada: o flow não pode conter ciclos." });
      return;
    }
    if (edges.some((edge) => edge.source === connection.source && edge.target === connection.target)) {
      setFeedback({ ok: false, text: "Essa ligação já existe." });
      return;
    }
    const edge = createEdge(connection.source, connection.target, "edge-" + crypto.randomUUID());
    setEdges((current) => addEdge({ ...edge, ...connection }, current));
    setFeedback(null);
    markDirty();
  }, [edges, nodes, setEdges, markDirty]);

  const selectedNode = nodes.find((node) => node.id === selectedId);
  const selectedObservation = selectedId ? observedNodeStates.get(selectedId) : undefined;
  const editDirty = Boolean(editDraft && selectedNode && JSON.stringify(editDraft) !== JSON.stringify(selectedNode.data));
  useEffect(() => {
    if (!dirty && !editDirty) return;
    const guardLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute("download")) return;
      const linkTarget = anchor.getAttribute("target");
      if (linkTarget && linkTarget.toLowerCase() !== "_self") return;
      const destination = new URL(anchor.href, window.location.href);
      if (destination.origin !== window.location.origin) return;
      if (destination.pathname === window.location.pathname && destination.search === window.location.search) return;
      event.preventDefault();
      event.stopPropagation();
      setPendingNavigation(destination.pathname + destination.search + destination.hash);
    };
    document.addEventListener("click", guardLink, true);
    return () => document.removeEventListener("click", guardLink, true);
  }, [dirty, editDirty]);
  const closeEdit = () => {
    if (editDirty) { setEditDiscardOpen(true); return; }
    setEditDraft(null);
    setEditIssue(null);
  };

  const addNode = (data: DraftNodeData) => {
    if (nodes.length >= 100) { setModalIssue("Limite de 100 etapas por flow."); return; }
    if (nodes.length > 0 && edges.length >= 200) { setModalIssue("Limite de 200 ligações por flow."); return; }
    const id = "node-" + crypto.randomUUID();
    const insertion = edges.find((edge) => edge.id === insertEdgeId);
    const target = insertion && nodes.find((node) => node.id === insertion.target);
    const validInsertion = Boolean(insertion && target && canConnect([...nodes, { id, type: "pipeline", position: target.position, data }], insertion.source, id) && canConnect([...nodes, { id, type: "pipeline", position: target.position, data }], id, insertion.target));
    if (insertion && target && validInsertion) {
      const position = { ...target.position };
      setNodes((current) => [...current.map((node) => node.position.x >= position.x ? { ...node, position: { ...node.position, x: node.position.x + 170 } } : node), { id, type: "pipeline", position, data }]);
      setEdges((current) => [...current.filter((edge) => edge.id !== insertion.id), createEdge(insertion.source, id, "edge-" + crypto.randomUUID()), createEdge(id, insertion.target, "edge-" + crypto.randomUUID())]);
    } else {
      const anchor = nodes.reduce<PipelineDraftNode | null>((rightmost, node) => !rightmost || node.position.x > rightmost.position.x ? node : rightmost, null);
      const lastX = nodes.reduce((largest, node) => Math.max(largest, node.position.x), 0);
      setNodes((current) => [...current, { id, type: "pipeline", position: { x: lastX + 170, y: anchor?.position.y ?? 210 }, data }]);
      if (anchor && canConnect([...nodes, { id, type: "pipeline", position: { x: lastX + 170, y: anchor.position.y }, data }], anchor.id, id)) setEdges((current) => [...current, createEdge(anchor.id, id, "edge-" + crypto.randomUUID())]);
    }
    setSelectedId(id);
    setSelectedEdgeId(null);
    setPanel(null);
    setEditDraft(null);
    setNewDraft(null);
    setInsertEdgeId(null);
    setFeedback(insertion && !validInsertion ? { ok: false, text: "Etapa adicionada sem substituir a conexão: ligue tipos compatíveis na ordem do flow." } : null);
    markDirty();
  };

  const startNewNode = (kind: DraftKind) => {
    setNewDraft(createDraftData(kind));
    setModalIssue(null);
    setPanel(null);
  };

  const saveNewNode = () => {
    if (!newDraft) return;
    const issue = validateDraftData(newDraft)[0];
    if (issue) { setModalIssue(issue); return; }
    addNode(newDraft);
  };

  const saveEdit = () => {
    if (!selectedId || !editDraft) return;
    const issue = validateDraftData(editDraft)[0];
    if (issue) { setEditIssue(issue); return; }
    setNodes((current) => current.map((node) => node.id === selectedId ? { ...node, data: editDraft } : node));
    setPanel(null);
    setEditDraft(null);
    setEditIssue(null);
    setFeedback(null);
    markDirty();
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    setNodes((current) => current.filter((node) => node.id !== selectedId));
    setEdges((current) => current.filter((edge) => edge.source !== selectedId && edge.target !== selectedId));
    setSelectedId(null);
    setSelectedEdgeId(null);
    setPanel(null);
    setEditDraft(null);
    setEditIssue(null);
    setFeedback(null);
    markDirty();
  };

  const validate = () => {
    if (flowName.trim().length < 2) { setFeedback({ ok: false, text: "Informe o nome do flow." }); return; }
    const issue = validateGraph(nodes, edges);
    if (issue) { setFeedback({ ok: false, text: issue }); return; }
    setFeedback({ ok: true, text: "Flow validado: " + nodes.length + " etapas e " + edges.length + " ligações. Rascunho local pronto para revisão." });
  };

  const saveFlow = useCallback(async () => {
    if (savingNow.current) return;
    if (editDirty) { setFeedback({ ok: false, text: "Salve as alterações da etapa aberta antes de salvar o flow." }); return; }
    if (flowName.trim().length < 2) { setFeedback({ ok: false, text: "Informe o nome do flow." }); return; }
    const issue = nodes.length ? validateGraph(nodes, edges) : null;
    if (issue) { setFeedback({ ok: false, text: issue }); return; }
    if (flowId && revision == null) { setFeedback({ ok: false, text: "A revisão atual é desconhecida. Recarregue o flow antes de salvar." }); return; }
    const savingVersion = editVersion.current;
    savingNow.current = true;
    setSaving(true);
    setFeedback(null);
    try {
      const response = await fetch(flowId ? `/api/pipelines/flows/${encodeURIComponent(flowId)}?tenantId=${tenantId}` : "/api/pipelines/flows", {
        method: flowId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", ...(flowId ? { "If-Match": `"rev-${revision}"` } : {}) },
        body: JSON.stringify(toStoredPayload(tenantId, flowName, nodes, edges)),
      });
      const payload: { flow?: StoredFlow; error?: string; currentRevision?: number } = await response.json();
      if (response.status === 409) { setConflict(true); return; }
      if (!response.ok || !payload.flow) throw new Error(readError(payload, `Não foi possível salvar (HTTP ${response.status}).`));
      const flow = payload.flow;
      setFlowId(flow.id);
      setRevision(flow.revision);
      blankFlow.current = false;
      setFlowList((current) => [{ id: flow.id, tenantId: flow.tenantId, name: flow.name, revision: flow.revision, updatedAt: flow.updatedAt }, ...current.filter((entry) => entry.id !== flow.id)]);
      if (editVersion.current === savingVersion) { setFlowName(flow.name); setDirty(false); }
      setFeedback({ ok: true, text: editVersion.current === savingVersion ? `Flow salvo. Revisão ${flow.revision}.` : `Revisão ${flow.revision} salva; há alterações novas ainda não salvas.` });
    } catch (cause) {
      setFeedback({ ok: false, text: cause instanceof Error ? cause.message : "Falha ao salvar o flow." });
    } finally {
      savingNow.current = false;
      setSaving(false);
    }
  }, [editDirty, flowName, nodes, edges, flowId, revision, tenantId]);

  const runSimulation = async () => {
    if (tenantId !== demoTenantId || simulationBusy || !flowId || revision == null || dirty || editDirty || loading) {
      setSimulationIssue("Salve o flow e todas as alterações antes de simular.");
      return;
    }
    setSimulationBusy(true);
    setSimulationIssue(null);
    const sequence = ++simulationSequence.current;
    const fingerprint = `${flowId}\0${revision}\0${simulationScenario}`;
    if (pendingSimulation.current?.fingerprint !== fingerprint) pendingSimulation.current = { fingerprint, key: crypto.randomUUID() };
    try {
      const response = await fetch("/api/pipelines/demo/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": pendingSimulation.current.key },
        body: JSON.stringify({ tenantId, flowId, scenario: simulationScenario }),
      });
      const payload: { run?: SimulatedRun; error?: string } | null = await response.json().catch(() => null);
      if (sequence !== simulationSequence.current) return;
      if (!response.ok || !payload?.run) throw new Error(readError(payload, `Não foi possível simular (HTTP ${response.status}).`));
      if (payload.run.flowId !== flowId || !Array.isArray(payload.run.nodes)) throw new Error("Resultado de simulação inválido.");
      setSimulationRun(payload.run);
      setPlaybackTimeMs(0);
      setPlaying(payload.run.nodes.length > 0);
      setSimulationDialog(false);
      setPanel(null);
      setFeedback(null);
      pendingSimulation.current = null;
    } catch (cause) {
      if (sequence === simulationSequence.current) setSimulationIssue(cause instanceof Error ? cause.message : "Falha ao simular o flow.");
    } finally {
      if (sequence === simulationSequence.current) setSimulationBusy(false);
    }
  };

  const loadSimulationHistory = useCallback(async (targetFlowId: string) => {
    const sequence = ++historySequence.current;
    setSimulationHistoryBusy(true);
    setSimulationHistoryIssue(null);
    try {
      const response = await fetch(`/api/pipelines/demo/runs?tenantId=${tenantId}&flowId=${encodeURIComponent(targetFlowId)}&limit=50`, { cache: "no-store" });
      const payload: { runs?: SimulatedRunSummary[]; error?: string } | null = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(payload?.runs)) throw new Error(readError(payload, `Não foi possível carregar as simulações (HTTP ${response.status}).`));
      if (sequence === historySequence.current) setSimulationHistory(payload.runs);
    } catch (cause) {
      if (sequence === historySequence.current) setSimulationHistoryIssue(cause instanceof Error ? cause.message : "Falha ao carregar as simulações.");
    } finally {
      if (sequence === historySequence.current) setSimulationHistoryBusy(false);
    }
  }, [tenantId]);

  const openSimulationHistory = () => {
    if (!flowId) return;
    setSimulationHistoryOpen(true);
    void loadSimulationHistory(flowId);
  };

  const openSimulationRun = async (runId: string) => {
    const currentFlowId = flowId;
    const sequence = historySequence.current;
    if (!currentFlowId) return;
    setSimulationHistoryBusy(true);
    setSimulationHistoryIssue(null);
    try {
      const response = await fetch(`/api/pipelines/demo/runs/${encodeURIComponent(runId)}?tenantId=${tenantId}`, { cache: "no-store" });
      const payload: { run?: SimulatedRun; error?: string } | null = await response.json().catch(() => null);
      if (sequence !== historySequence.current) return;
      if (!response.ok || !payload?.run) throw new Error(readError(payload, `Não foi possível abrir a simulação (HTTP ${response.status}).`));
      if (payload.run.flowId !== currentFlowId || !Array.isArray(payload.run.nodes)) throw new Error("Esta simulação pertence a outro flow.");
      setSimulationRun(payload.run);
      setPlaybackTimeMs(payload.run.totalDurationMs);
      setPlaying(false);
      setSimulationHistoryOpen(false);
    } catch (cause) {
      if (sequence === historySequence.current) setSimulationHistoryIssue(cause instanceof Error ? cause.message : "Falha ao abrir a simulação.");
    } finally {
      if (sequence === historySequence.current) setSimulationHistoryBusy(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!saving && !loading && !error) void saveFlow();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saveFlow, saving, loading, error]);

  const performSwitch = async (target: string | "new" | "reset") => {
    setPendingSwitch(null);
    if (target === "new" || (target === "reset" && !flowId && blankFlow.current)) {
      loadSequence.current += 1;
      blankFlow.current = true;
      setFlowId(null); setRevision(null); setFlowName("Novo flow"); setNodes([]); setEdges([]);
      setSelectedId(null); setSelectedEdgeId(null); setPanel(null); setNewDraft(null); setEditDraft(null);
      editVersion.current = 0; setDirty(false); setError(null); setFeedback(null); setLoading(false);
      simulationSequence.current += 1; historySequence.current += 1;
      pendingSimulation.current = null;
      setSimulationRun(null); setPlaying(false); setSimulationHistoryOpen(false);
      return;
    }
    await openFlow(target === "reset" ? flowId : target);
  };

  const requestSwitch = (target: string | "new" | "reset") => {
    if (savingNow.current) { setFeedback({ ok: false, text: "Aguarde o salvamento terminar antes de trocar de flow." }); return; }
    if (simulationBusy) { setFeedback({ ok: false, text: "Aguarde a simulação terminar antes de trocar de flow." }); return; }
    if (dirty || editDirty) { setPendingSwitch(target); return; }
    void performSwitch(target);
  };

  const switchTenant = (target: string) => {
    if (!tenantOptions.includes(target) || target === tenantId) return;
    if (savingNow.current || simulationBusy) return;
    loadSequence.current += 1;
    historySequence.current += 1;
    simulationSequence.current += 1;
    pendingSimulation.current = null;
    setPendingTenant(null);
    setFlowList([]); setFlowId(null); setRevision(null); setFlowName("Flow");
    setNodes([]); setEdges([]); setSelectedId(null); setSelectedEdgeId(null);
    setEditing(false);
    setPanel(null); setNewDraft(null); setEditDraft(null); setSimulationRun(null);
    setSimulationDialog(false); setSimulationHistoryOpen(false); setPlaying(false);
    setInventoryHints(null); setFeedback(null); setError(null); setLoading(true);
    editVersion.current = 0; setDirty(false);
    setTenantId(target);
    setPreferredTenantId(target);
  };

  const requestTenantSwitch = (target: string) => {
    if (target === tenantId) return;
    if (savingNow.current || simulationBusy) { setFeedback({ ok: false, text: "Aguarde a operação atual antes de trocar de cliente." }); return; }
    if (dirty || editDirty) { setPendingTenant(target); return; }
    switchTenant(target);
  };
  const cancelTenantSwitch = () => { setPendingTenant(null); setPreferredTenantId(tenantId); };

  useEffect(() => {
    if (preferredTenantId && preferredTenantId !== tenantId && tenantOptions.includes(preferredTenantId)) {
      requestTenantSwitch(preferredTenantId);
    }
  // A troca passa por requestTenantSwitch para proteger alterações não salvas.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredTenantId, tenantOptions, tenantId]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b border-white/10 bg-[#202126] px-3 py-2 md:px-4">
        <Link href="/pipelines/overview" aria-label="Abrir painel de Pipelines" className="flex size-8 shrink-0 items-center justify-center rounded-lg text-[#b9b6b1] hover:bg-white/10 hover:text-[#f5f0e7]"><ArrowLeft className="size-4" /></Link>
        <div className="min-w-0">
          <p className="text-[.625rem] font-semibold uppercase tracking-[.13em] text-[#ffb03f]">{tenantId === demoTenantId ? "EDITOR DE FLOWS" : "OPERAÇÃO / FLOW"}</p>
          <input aria-label="Nome do flow" value={flowName} readOnly={operationMode} onChange={(event) => { setFlowName(event.target.value); markDirty(); }} className="min-w-0 max-w-[15rem] border-0 bg-transparent p-0 text-sm font-semibold text-[#f5f0e7] outline-none focus:text-[#ffb03f]" />
        </div>
        <label className="flex items-center gap-1.5 text-[.6875rem] text-[#b9b6b1]">Cliente
          <select aria-label="Cliente do flow" value={tenantId} onChange={(event) => requestTenantSwitch(event.target.value)} className="max-w-[10rem] rounded-lg border border-white/15 bg-[#17181c] px-2 py-1.5 text-xs text-[#f5f0e7] outline-none focus:border-[#ffb03f]">
            {tenantOptions.map((id) => <option key={id} value={id}>{id === demoTenantId ? "Demonstração" : id}</option>)}
          </select>
        </label>
        {tenantListIssue && <span role="status" title={tenantListIssue} className="max-w-32 truncate text-[.625rem] text-[#ffb3aa]">Lista de clientes indisponível</span>}
        <select aria-label="Abrir flow salvo" value={flowId ?? ""} onChange={(event) => { if (event.target.value) requestSwitch(event.target.value); }} className="max-w-[10rem] rounded-lg border border-white/15 bg-[#17181c] px-2 py-1.5 text-xs text-[#d2cec7] outline-none focus:border-[#ffb03f]">
          <option value="">{flowId ? "Selecionar flow" : "Novo rascunho"}</option>
          {flowList.map((flow) => <option key={flow.id} value={flow.id}>{flow.name}</option>)}
        </select>
        {!operationMode && <button type="button" onClick={() => requestSwitch("new")} className="rounded-lg border border-white/15 px-2.5 py-1.5 text-xs text-[#d2cec7] hover:border-[#ffb03f]/50">Novo flow</button>}
        <span role="status" className="hidden rounded-full border border-white/10 px-2 py-0.5 text-[.6875rem] text-[#b9b6b1] sm:inline">{dirty || editDirty ? "Alterações não salvas" : flowId ? `Salvo · rev. ${revision}` : "Novo rascunho"}</span>
        <span className="hidden text-xs text-[#92918f] lg:inline">{nodes.length} etapas · {edges.length} ligações</span>
        <div className="ml-auto flex items-center gap-1.5">
          {operationMode && flowId && <Link href={`/pipelines/manual?tenantId=${encodeURIComponent(tenantId)}&flowId=${encodeURIComponent(flowId)}`} className="rounded-lg border border-[#8cd7ae]/40 px-2.5 py-1.5 text-xs font-semibold text-[#a9e5c2] hover:bg-[#8cd7ae]/10">Pré-validar flow</Link>}
          {tenantId !== demoTenantId && <button type="button" onClick={() => { if (editing && (dirty || editDirty)) { setFeedback({ ok: false, text: "Salve ou descarte as alterações antes de voltar ao acompanhamento." }); return; } setSelectedId(null); setEditDraft(null); setEditing((value) => !value); }} className="inline-flex items-center gap-1.5 rounded-lg border border-[#ffb03f]/45 px-2.5 py-1.5 text-xs font-semibold text-[#ffcb7f] hover:bg-[#ffb03f]/10"><Pencil className="size-3.5" />{operationMode ? "Editar flow" : "Acompanhar"}</button>}
          {!operationMode && <>
          <button type="button" onClick={() => setEditDeleteOpen(true)} disabled={!selectedId} aria-label="Excluir etapa selecionada" title="Excluir etapa selecionada" className="rounded-lg border border-white/15 p-1.5 text-[#b9b6b1] hover:text-[#ff9186] disabled:opacity-35"><Trash2 className="size-4" /></button>
          <button type="button" onClick={validate} disabled={loading || !!error} className="inline-flex items-center gap-1.5 rounded-lg bg-[#ffb03f] px-2.5 py-1.5 text-xs font-semibold text-[#242326] hover:bg-[#ffc16a] disabled:opacity-45"><Check className="size-4" />Validar</button>
          <button type="button" onClick={() => void saveFlow()} disabled={saving || loading || !!error || (!dirty && !!flowId)} className="inline-flex items-center gap-1 rounded-lg border border-[#ffb03f]/50 px-2.5 py-1.5 text-xs font-semibold text-[#ffb03f] hover:bg-[#ffb03f]/10 disabled:opacity-40"><Save className="size-3.5" />{saving ? "Salvando..." : "Salvar flow"}</button>
          {tenantId === demoTenantId && <><button type="button" onClick={openSimulationHistory} disabled={!flowId || loading || dirty || editDirty} title="Ver simulações recentes deste flow" aria-label="Histórico de simulações" className="rounded-lg border border-white/15 p-1.5 text-[#b9b6b1] hover:border-[#ffb03f]/50 hover:text-[#ffb03f] disabled:opacity-35"><History className="size-4" /></button>
          <button type="button" onClick={() => { setSimulationScenario("success"); setSimulationIssue(null); setSimulationDialog(true); }} disabled={!flowId || loading || saving || dirty || editDirty || nodes.length === 0 || simulationBusy} title={!flowId || dirty || editDirty ? "Salve o flow antes de simular" : "Simular com dados fictícios"} className="inline-flex items-center gap-1.5 rounded-lg border border-[#8cd7ae]/45 px-2.5 py-1.5 text-xs font-semibold text-[#a9e5c2] hover:bg-[#8cd7ae]/10 disabled:opacity-40"><Play className="size-3.5" />Simular</button></>}
          <button type="button" onClick={() => requestSwitch("reset")} aria-label="Descartar alterações" title="Descartar alterações" className="rounded-lg border border-white/15 p-1.5 text-[#b9b6b1] hover:text-[#f5f0e7]"><RotateCcw className="size-4" /></button>
          </>}
        </div>
      </header>
      {tenantId !== demoTenantId && <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-white/10 bg-[#1d1e23] px-4 py-2 text-[.6875rem] text-[#b9b6b1]">
        <strong className="font-semibold uppercase tracking-[.1em] text-[#d2cec7]">Última observação · {tenantId}</strong>
        {observationLoading && !currentObservedTenant ? <span>Carregando evidências...</span>
          : observationIssue && !currentObservedTenant ? <span className="text-[#ffb3aa]">{observationIssue}</span>
          : currentObservedTenant?.monitoringEnabled === false ? <span>Ponte não habilitada. Nenhum status real de job disponível.</span>
          : !observedRun ? <span>Sem snapshot confiável deste cliente; os nós permanecem neutros.</span>
          : <><span>Run iniciada em {formatDate(observedRun.startedAt)}</span>{observedRunDuration != null && <span>Duração observada: {formatDuration(observedRunDuration)}</span>}<span>{observedNodeStates.size} de {flowJobCount} jobs com evidência no log</span><span>ETL: {observedRun.evidence === "ambiguous" && !observedRun.verification ? "não confirmado; log ambíguo" : etlLabel(observedRun)}</span>{currentObservedTenant?.agentStatus === "offline" && <span className="text-[#ffcb7f]">Ponte offline; observação pode estar antiga.</span>}</>}
        {observationIssue && currentObservedTenant && <span className="text-[#ffb3aa]">Atualização falhou; exibindo a última leitura.</span>}
        <button type="button" onClick={() => setObservationReload((value) => value + 1)} disabled={observationLoading} aria-label="Atualizar observação do flow" title="Atualizar observação" className="ml-auto rounded-md p-1 text-[#b9b6b1] hover:bg-white/[.05] hover:text-[#ffb03f] disabled:opacity-40"><RefreshCcw className={`size-3.5 ${observationLoading ? "animate-spin" : ""}`} /></button>
        {partialObservation && <span className="basis-full text-[#ffcb7f]">Observação parcial: {observedNodeStates.size} de {flowJobCount} jobs associados ao flow. A barra geral não se aplica a esta execução.</span>}
        {observedRun && flowJobCount > 0 && !partialObservation && <div className="flex basis-full items-center gap-3" aria-label={`${finishedObservedJobs} de ${flowJobCount} jobs com fim observado no log`}>
          <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-[#ffb03f] transition-[width] duration-500" style={{ width: `${observedJobProgress}%` }} /></div>
          <span className="shrink-0 font-mono tabular-nums text-[#f5d69e]">{finishedObservedJobs}/{flowJobCount} jobs</span>
          <span className="hidden text-[#92918f] md:inline">Fins observados; não indica percentual de tempo.</span>
        </div>}
      </div>}
      {currentLocalRun && <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#8cd7ae]/25 bg-[#8cd7ae]/[.05] px-4 py-2 text-[.6875rem] text-[#d2cec7]"><strong className="text-[#a9e5c2]">Leitura local de amostra · {currentLocalRun.state === "running" ? "em andamento" : currentLocalRun.state === "succeeded" ? "encerrada" : currentLocalRun.state === "partial" ? "parcial: etapas ignoradas" : currentLocalRun.state === "failed" ? "com falha" : currentLocalRun.state === "cancelled" ? "cancelada" : "resultado incerto"}</strong><span>{localJobStates.size} jobs com evento recebido</span><span>Somente eventos do agente; sem percentual estimado.</span><Link href={`/pipelines/manual?tenantId=${encodeURIComponent(tenantId)}&flowId=${encodeURIComponent(flowId ?? "")}`} className="ml-auto text-[#ffcb7f] hover:underline">Abrir diário da leitura</Link></div>}
      {localRunIssue && <div role="alert" className="border-b border-[#ff9186]/25 bg-[#ff9186]/[.05] px-4 py-2 text-xs text-[#ffb3aa]">{localRunIssue}</div>}
      <section className="relative min-h-0 flex-1 bg-[#18191d]" aria-label="Canvas do flow">
        <div ref={canvasRef} className="absolute inset-0">
          {loading ? <div className="h-full p-5" role="status" aria-label="Carregando flow"><div className="brand-skeleton h-full rounded-xl" /></div>
            : error ? <div role="alert" className="m-5 max-w-md rounded-xl border border-[#ff9186]/30 bg-[#382321] p-4 text-sm text-[#ffd0ca]"><p>{error}</p><button type="button" onClick={() => setListReloadToken((value) => value + 1)} className="mt-3 rounded-lg border border-[#ff9186]/40 px-3 py-1.5 text-xs hover:bg-white/10">Tentar novamente</button></div>
            : <PipelineLocalRunContext.Provider value={localJobStates}><PipelineObservationContext.Provider value={observedNodeStates}><PipelineSimulationContext.Provider value={simulatedNodeStates}><PipelineEdgeInsertContext.Provider value={operationMode ? null : (edgeId) => { setInsertEdgeId(edgeId); setSelectedEdgeId(edgeId); setSelectedId(null); setEditDraft(null); setPanel("catalog"); }}><ReactFlow<PipelineDraftNode, Edge>
                nodes={nodes}
                edges={edges}
                nodeTypes={pipelineNodeTypes}
                edgeTypes={pipelineEdgeTypes}
                onNodesChange={onCanvasNodesChange}
                onEdgesChange={onEdgesChange}
                onNodesDelete={operationMode ? undefined : markDirty}
                onEdgesDelete={operationMode ? undefined : markDirty}
                onConnect={operationMode ? undefined : onConnect}
                onNodeDragStop={operationMode ? undefined : markDirty}
                nodesDraggable={!operationMode}
                nodesConnectable={!operationMode}
                deleteKeyCode={operationMode ? null : ["Backspace", "Delete"]}
                edgesFocusable={!operationMode}
                onNodeClick={(_, node) => { setSelectedId(node.id); setSelectedEdgeId(null); setPanel(null); if (!operationMode) { setEditDraft({ ...node.data, config: { ...node.data.config }, mappings: node.data.mappings.map((row) => ({ ...row })) }); setEditIssue(null); } }}
                onEdgeClick={operationMode ? undefined : (_, edge) => { setSelectedEdgeId(edge.id); setSelectedId(null); setEditDraft(null); setPanel(null); }}
                onPaneClick={() => { setSelectedId(null); setSelectedEdgeId(null); setEditDraft(null); setPanel(null); }}
                connectionLineType={ConnectionLineType.Bezier}
                connectionLineStyle={edgeStyle}
                defaultEdgeOptions={{ type: "pipeline" }}
              ><Background color="#393a43" gap={24} size={1} /><Controls showInteractive={false} /></ReactFlow></PipelineEdgeInsertContext.Provider></PipelineSimulationContext.Provider></PipelineObservationContext.Provider></PipelineLocalRunContext.Provider>}
          {feedback && <div role={feedback.ok ? "status" : "alert"} className={"absolute bottom-4 left-4 z-20 max-w-md rounded-lg border px-3 py-2 text-xs shadow-xl " + (feedback.ok ? "border-[#8cd7ae]/40 bg-[#1d3028] text-[#b8e8cc]" : "border-[#ff9186]/40 bg-[#382321] text-[#ffd0ca]")}>{feedback.text}</div>}
        </div>
        {simulationRun && <SimulationResultPanel run={simulationRun} currentRevision={revision} playbackTimeMs={playbackTimeMs} playing={playing} onClose={() => { setSimulationRun(null); setPlaying(false); }} onReplay={() => { setPlaybackTimeMs(0); setPlaying(true); }} />}
        {panel && <button type="button" className="absolute inset-0 z-10 cursor-default" aria-label="Fechar painel lateral" onClick={() => { setPanel(null); setEditDraft(null); setInsertEdgeId(null); }} />}
        {!operationMode && <button type="button" onClick={() => { if (editDirty) { setFeedback({ ok: false, text: "Salve ou cancele a edição da etapa antes de adicionar outra." }); return; } setEditDraft(null); setInsertEdgeId(selectedEdgeId); setPanel((current) => current === "catalog" ? null : "catalog"); }} aria-label="Adicionar etapa" title="Adicionar etapa" className="absolute right-4 top-4 z-30 flex size-11 items-center justify-center rounded-xl bg-[#ffb03f] text-[#242326] shadow-[0_7px_20px_rgba(0,0,0,0.32)] transition hover:bg-[#ffc16a]"><Plus className="size-5" /></button>}
        {!operationMode && panel === "catalog" && <aside className="absolute bottom-4 right-4 top-16 z-20 flex w-[min(20rem,calc(100vw-6rem))] flex-col overflow-hidden rounded-xl border border-white/15 bg-[#1f2025] shadow-[-14px_16px_45px_rgba(0,0,0,0.38)]" aria-label="Adicionar elementos"><div className="min-h-0 flex-1"><PipelineNodeCatalog onAdd={startNewNode} /></div>{insertEdgeId && <p className="border-t border-white/10 px-4 py-2 text-[.6875rem] text-[#ffb03f]">A nova etapa entrará nesta conexão.</p>}</aside>}
        {operationMode && selectedNode && <aside className="absolute bottom-4 right-4 top-4 z-30 w-[min(21rem,calc(100vw-5rem))] overflow-y-auto rounded-xl border border-white/15 bg-[#1f2025] p-4 shadow-[-14px_16px_45px_rgba(0,0,0,0.38)]" aria-label="Detalhes da etapa observada">
          <div className="flex items-start justify-between gap-3"><div><p className="text-[.6875rem] font-semibold uppercase tracking-[.1em] text-[#ffb03f]">Etapa · {selectedNode.data.kind}</p><h2 className="mt-1 text-sm font-semibold text-[#f5f0e7]">{selectedNode.data.label}</h2></div><button type="button" onClick={() => setSelectedId(null)} aria-label="Fechar detalhes" className="rounded-md p-1 text-[#b9b6b1] hover:bg-white/10"><X className="size-4" /></button></div>
          {selectedNode.data.kind === "job" ? <div className="mt-4 space-y-3 text-xs text-[#d2cec7]">
            <p>Estado: <strong className="text-[#f5f0e7]">{selectedObservation?.status === "success" ? "Fim confirmado no log" : selectedObservation?.status === "failed" ? "Falha observada" : "Sem fim confirmado"}</strong></p>
            <p>Tempo total: <strong className="font-mono text-[#f5f0e7]">{selectedObservation?.totalSeconds != null ? `${selectedObservation.totalSeconds.toFixed(2)} s` : "—"}</strong></p>
            {selectedObservation?.stages.length ? <div className="space-y-1 border-t border-white/10 pt-3"><p className="font-semibold text-[#f5f0e7]">Etapas medidas no último log</p>{selectedObservation.stages.map((stage, index) => <div key={`${stage.stage}-${index}`} className="flex justify-between gap-3"><span>{stage.stage === "extraction" ? "Extração" : stage.stage === "normalization" ? "Normalização" : stage.stage === "mapping" ? "Mapping" : stage.stage === "validation" ? "Validação" : "Carga"}</span><span className="font-mono tabular-nums text-[#f5f0e7]" title={stage.basis === "measured" ? "Medido pelo job" : "Derivado dos horários do log"}>{stage.durationSeconds.toFixed(2)} s{stage.basis === "log_timestamps" ? " *" : ""}</span></div>)}{selectedObservation.stages.some((stage) => stage.basis === "log_timestamps") && <p className="text-[.6875rem] text-[#92918f]">* Tempo derivado dos horários do log.</p>}</div> : null}
            {selectedObservation?.lastStageStarted && <p>Última etapa iniciada: <strong className="text-[#f5f0e7]">{selectedObservation.lastStageStarted.stage}</strong><span className="mt-1 block text-[#92918f]">O início no log não confirma que o processo ainda está ativo.</span></p>}
            <Link href={`/pipelines/runs?tenantId=${encodeURIComponent(tenantId)}`} className="inline-block text-[#ffb03f] hover:underline">Abrir histórico de execuções</Link>
            <PipelineJobPreview key={`${tenantId}:${selectedNode.id}`} tenantId={tenantId} jobName={selectedNode.data.config.jobRef || selectedNode.data.label} />
          </div> : selectedNode.data.kind === "source" && selectedNode.data.config.type === "google_sheets" ? <div className="mt-4 text-xs text-[#d2cec7]"><p className="text-[#b9b6b1]">Escolha explicitamente uma fonte Sheets local autorizada. Esta amostra não executa o nó do canvas nem altera o estado do flow.</p><PipelinesSheetsPreview key={`${tenantId}:${selectedNode.id}`} tenantId={tenantId} compact /></div> : <p className="mt-4 text-xs text-[#b9b6b1]">Esta etapa compõe o flow; a telemetria atual mede jobs individualmente.</p>}
        </aside>}
      </section>
      <Dialog open={!operationMode && editDraft !== null && selectedId !== null} onOpenChange={(open) => { if (!open) closeEdit(); }}>
        <DialogContent showCloseButton={false} className="flex h-[min(76vh,42rem)] w-[min(34rem,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden border-white/15 bg-[#1e1f23] p-0 text-[#f5f0e7]">
          <DialogTitle className="sr-only">Configurar etapa</DialogTitle>
          <DialogDescription className="sr-only">Revise os campos da etapa selecionada e salve as alterações.</DialogDescription>
          <div className="min-h-0 flex-1"><PipelineNodeInspector key={selectedId} data={editDraft} inventory={inventoryHints} onChange={(data) => { setEditDraft(data); setEditIssue(null); }} onClose={closeEdit} /></div>
          <div className="shrink-0 border-t border-white/10 bg-[#202126] px-4 py-3">
            {editIssue && <p role="alert" className="mb-2 text-xs text-[#ffb3aa]">{editIssue}</p>}
            <div className="flex flex-wrap justify-end gap-2"><button type="button" onClick={closeEdit} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7] hover:bg-white/10">Cancelar</button><button type="button" onClick={() => setEditDeleteOpen(true)} className="rounded-lg border border-[#ff9186]/35 px-3 py-2 text-xs text-[#ffb3aa] hover:bg-[#ff9186]/10">Excluir etapa</button><button type="button" onClick={saveEdit} disabled={!editDirty} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] hover:bg-[#ffc16a] disabled:opacity-40">Salvar alterações</button></div>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={editDiscardOpen} onOpenChange={setEditDiscardOpen}>
        <DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]">
          <DialogTitle>Descartar mudanças da etapa?</DialogTitle>
          <DialogDescription className="text-sm text-[#b9b6b1]">Os campos alterados nesta etapa ainda não foram salvos no canvas.</DialogDescription>
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setEditDiscardOpen(false)} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7]">Voltar</button><button type="button" onClick={() => { setEditDiscardOpen(false); setEditDraft(null); setEditIssue(null); }} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326]">Descartar mudanças</button></div>
        </DialogContent>
      </Dialog>
      <Dialog open={editDeleteOpen} onOpenChange={setEditDeleteOpen}>
        <DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]">
          <DialogTitle>Excluir etapa?</DialogTitle>
          <DialogDescription className="text-sm text-[#b9b6b1]">{selectedNode?.data.label} e suas ligações serão removidas do rascunho do flow.</DialogDescription>
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setEditDeleteOpen(false)} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7]">Cancelar</button><button type="button" onClick={() => { setEditDeleteOpen(false); deleteSelected(); }} className="rounded-lg bg-[#ff9186] px-3 py-2 text-xs font-semibold text-[#2a1d1d]">Excluir etapa</button></div>
        </DialogContent>
      </Dialog>
      <Dialog open={newDraft !== null} onOpenChange={(open) => { if (!open) { setNewDraft(null); setModalIssue(null); setInsertEdgeId(null); } }}>
        <DialogContent showCloseButton={false} className="flex h-[min(76vh,42rem)] w-[min(34rem,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden border-white/15 bg-[#1e1f23] p-0 text-[#f5f0e7]">
          <DialogTitle className="sr-only">Configurar nova etapa</DialogTitle>
          <DialogDescription className="sr-only">Preencha os campos e salve para inserir a etapa no flow.</DialogDescription>
          <div className="min-h-0 flex-1">
            <PipelineNodeInspector data={newDraft} inventory={inventoryHints} onChange={(data) => { setNewDraft(data); setModalIssue(null); }} onClose={() => { setNewDraft(null); setModalIssue(null); setInsertEdgeId(null); }} />
          </div>
          <div className="shrink-0 border-t border-white/10 bg-[#202126] px-4 py-3">
            {modalIssue && <p role="alert" className="mb-2 text-xs text-[#ffb3aa]">{modalIssue}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setNewDraft(null); setModalIssue(null); setInsertEdgeId(null); }} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7] hover:bg-white/10">Cancelar</button>
              <button type="button" onClick={saveNewNode} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] hover:bg-[#ffc16a]">Salvar e adicionar</button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <SimulationSetupDialog open={simulationDialog} flowName={flowName} availableKinds={availableKinds} scenario={simulationScenario} onScenario={(scenario) => { setSimulationScenario(scenario); setSimulationIssue(null); pendingSimulation.current = null; }} busy={simulationBusy} issue={simulationIssue} onClose={() => setSimulationDialog(false)} onRun={() => void runSimulation()} />
      <SimulationHistoryDialog open={simulationHistoryOpen} runs={simulationHistory} loading={simulationHistoryBusy} issue={simulationHistoryIssue} onClose={() => setSimulationHistoryOpen(false)} onRetry={() => { if (flowId) void loadSimulationHistory(flowId); }} onOpenRun={(id) => void openSimulationRun(id)} />
      <Dialog open={pendingSwitch !== null} onOpenChange={(open) => { if (!open) setPendingSwitch(null); }}>
        <DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]">
          <DialogTitle>Descartar alterações?</DialogTitle>
          <DialogDescription className="text-sm text-[#b9b6b1]">As mudanças deste flow ainda não foram salvas. Você pode voltar para salvá-las antes de continuar.</DialogDescription>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPendingSwitch(null)} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7]">Voltar ao editor</button>
            <button type="button" onClick={() => { if (pendingSwitch) void performSwitch(pendingSwitch); }} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326]">Descartar e continuar</button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={pendingNavigation !== null} onOpenChange={(open) => { if (!open) setPendingNavigation(null); }}>
        <DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]">
          <DialogTitle>Sair do editor sem salvar?</DialogTitle>
          <DialogDescription className="text-sm text-[#b9b6b1]">As alterações deste flow ainda não foram salvas. Volte ao editor para salvar antes de sair.</DialogDescription>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPendingNavigation(null)} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7]">Voltar ao editor</button>
            <button type="button" onClick={() => { const href = pendingNavigation; setPendingNavigation(null); if (href) router.push(href); }} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326]">Descartar e sair</button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={pendingTenant !== null} onOpenChange={(open) => { if (!open) cancelTenantSwitch(); }}>
        <DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]">
          <DialogTitle>Trocar de cliente?</DialogTitle>
          <DialogDescription className="text-sm text-[#b9b6b1]">As alterações deste flow ainda não foram salvas. Salve antes de trocar de cliente ou descarte este rascunho.</DialogDescription>
          <div className="flex justify-end gap-2"><button type="button" onClick={cancelTenantSwitch} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7]">Voltar ao editor</button><button type="button" disabled={saving || simulationBusy} onClick={() => { if (pendingTenant) switchTenant(pendingTenant); }} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] disabled:opacity-40">{saving ? "Aguardando salvamento..." : "Descartar e trocar"}</button></div>
        </DialogContent>
      </Dialog>
      <Dialog open={conflict} onOpenChange={setConflict}>
        <DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]">
          <DialogTitle>Este flow mudou em outra sessão</DialogTitle>
          <DialogDescription className="text-sm text-[#b9b6b1]">Sua edição foi mantida nesta tela, mas não substituiu a revisão mais recente. Recarregue o flow salvo para continuar a partir dela.</DialogDescription>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setConflict(false)} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7]">Continuar revisando</button>
            <button type="button" onClick={() => { setConflict(false); setFlowId(null); setRevision(null); blankFlow.current = true; setFlowName((name) => `${name} (cópia)`); markDirty(); }} className="rounded-lg border border-[#ffb03f]/45 px-3 py-2 text-xs font-semibold text-[#ffb03f]">Criar cópia</button>
            <button type="button" onClick={() => { setConflict(false); void openFlow(flowId); }} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326]">Recarregar revisão</button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function PipelinesDemo() {
  return (
    <main className="h-[calc(100vh-7rem)] min-h-[28rem] overflow-hidden lg:h-[calc(100vh-4rem)]">
      <ReactFlowProvider><EditorCanvas /></ReactFlowProvider>
    </main>
  );
}
