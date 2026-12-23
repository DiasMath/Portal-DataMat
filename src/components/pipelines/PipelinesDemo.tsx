"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, Plus, RotateCcw, Trash2 } from "lucide-react";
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
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { DemoFlowView } from "./model";
import { pipelineNodeTypes, type PipelineDraftNode } from "./PipelineCanvasNode";
import { pipelineEdgeTypes } from "./PipelineCanvasEdge";
import { PipelineNodeCatalog } from "./PipelineNodeCatalog";
import { PipelineNodeInspector, createDraftData, validateDraftData, type DraftKind, type DraftNodeData } from "./PipelineNodeInspector";

const edgeStyle = { stroke: "#8b929d", strokeWidth: 2.3 };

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

function validateGraph(nodes: PipelineDraftNode[], edges: Edge[]): string | null {
  if (!nodes.length) return "Adicione pelo menos uma etapa.";
  for (const node of nodes) {
    const issue = validateDraftData(node.data)[0];
    if (issue) return node.data.label + ": " + issue;
  }
  const ids = new Set(nodes.map((node) => node.id));
  if (edges.some((edge) => !ids.has(edge.source) || !ids.has(edge.target))) return "Há uma ligação com etapa inexistente.";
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
  const [nodes, setNodes, onNodesChange] = useNodesState<PipelineDraftNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [flowName, setFlowName] = useState("Flow");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, setPanel] = useState<"catalog" | "inspector" | null>(null);
  const [newDraft, setNewDraft] = useState<DraftNodeData | null>(null);
  const [modalIssue, setModalIssue] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const { getNodes, setViewport } = useReactFlow<PipelineDraftNode, Edge>();
  const nodesInitialized = useNodesInitialized();
  const canvasRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(null);
      setFeedback(null);
      try {
        const response = await fetch("/api/pipelines/demo", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Não foi possível carregar o flow (HTTP " + response.status + ").");
        const data: DemoFlowView = await response.json();
        if (data.mode !== "demo" || !data.flow || !Array.isArray(data.flow.nodes) || !Array.isArray(data.flow.edges)) {
          throw new Error("Resposta inválida do flow.");
        }
        setFlowName(data.flow.name);
        setNodes(data.flow.nodes.map((item, index) => ({
          id: item.id,
          type: "pipeline",
          position: { x: 85 + index * 170, y: 210 },
          data: exampleData(item.kind, item.label),
        })));
        setEdges(data.flow.edges.map((item, index) => createEdge(item.source, item.target, "flow-edge-" + index)));
        setSelectedId(null);
        setPanel(null);
        setNewDraft(null);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Falha ao carregar o flow.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [reloadToken, setNodes, setEdges]);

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

  const selected = useMemo(() => nodes.find((node) => node.id === selectedId) ?? null, [nodes, selectedId]);
  const onConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target) return;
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
  }, [edges, setEdges]);

  const addNode = (data: DraftNodeData) => {
    const id = "node-" + crypto.randomUUID();
    const anchor = nodes.reduce<PipelineDraftNode | null>((rightmost, node) => !rightmost || node.position.x > rightmost.position.x ? node : rightmost, null);
    const lastX = nodes.reduce((largest, node) => Math.max(largest, node.position.x), 0);
    const node: PipelineDraftNode = {
      id,
      type: "pipeline",
      position: { x: lastX + 170, y: anchor?.position.y ?? 210 },
      data,
    };
    setNodes((current) => [...current, node]);
    if (anchor) setEdges((current) => [...current, createEdge(anchor.id, id, "edge-" + crypto.randomUUID())]);
    setSelectedId(id);
    setPanel("inspector");
    setNewDraft(null);
    setFeedback(null);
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

  const updateSelected = (data: DraftNodeData) => {
    if (!selectedId) return;
    setNodes((current) => current.map((node) => node.id === selectedId ? { ...node, data } : node));
    setFeedback(null);
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    setNodes((current) => current.filter((node) => node.id !== selectedId));
    setEdges((current) => current.filter((edge) => edge.source !== selectedId && edge.target !== selectedId));
    setSelectedId(null);
    setPanel(null);
    setFeedback(null);
  };

  const validate = () => {
    if (flowName.trim().length < 2) { setFeedback({ ok: false, text: "Informe o nome do flow." }); return; }
    const issue = validateGraph(nodes, edges);
    if (issue) { setFeedback({ ok: false, text: issue }); return; }
    setFeedback({ ok: true, text: "Flow validado: " + nodes.length + " etapas e " + edges.length + " ligações. Rascunho local pronto para revisão." });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b border-white/10 bg-[#202126] px-3 py-2 md:px-4">
        <Link href="/pipelines" aria-label="Voltar a Pipelines" className="flex size-8 shrink-0 items-center justify-center rounded-lg text-[#b9b6b1] hover:bg-white/10 hover:text-[#f5f0e7]"><ArrowLeft className="size-4" /></Link>
        <div className="min-w-0">
          <p className="text-[.625rem] font-semibold uppercase tracking-[.13em] text-[#ffb03f]">EDITOR DE FLOWS</p>
          <input aria-label="Nome do flow" value={flowName} onChange={(event) => setFlowName(event.target.value)} className="min-w-0 max-w-[15rem] border-0 bg-transparent p-0 text-sm font-semibold text-[#f5f0e7] outline-none focus:text-[#ffb03f]" />
        </div>
        <span className="hidden rounded-full border border-white/10 px-2 py-0.5 text-[.6875rem] text-[#b9b6b1] sm:inline">Rascunho local</span>
        <span className="hidden text-xs text-[#92918f] lg:inline">{nodes.length} etapas · {edges.length} ligações</span>
        <div className="ml-auto flex items-center gap-1.5">
          <button type="button" onClick={deleteSelected} disabled={!selectedId} aria-label="Excluir etapa selecionada" title="Excluir etapa selecionada" className="rounded-lg border border-white/15 p-1.5 text-[#b9b6b1] hover:text-[#ff9186] disabled:opacity-35"><Trash2 className="size-4" /></button>
          <button type="button" onClick={validate} disabled={loading || !!error} className="inline-flex items-center gap-1.5 rounded-lg bg-[#ffb03f] px-2.5 py-1.5 text-xs font-semibold text-[#242326] hover:bg-[#ffc16a] disabled:opacity-45"><Check className="size-4" />Validar</button>
          <button type="button" onClick={() => setReloadToken((value) => value + 1)} aria-label="Recomeçar flow" title="Recomeçar flow" className="rounded-lg border border-white/15 p-1.5 text-[#b9b6b1] hover:text-[#f5f0e7]"><RotateCcw className="size-4" /></button>
        </div>
      </header>
      <section className="relative min-h-0 flex-1 bg-[#18191d]" aria-label="Canvas do flow">
        <div ref={canvasRef} className="absolute inset-0">
          {loading ? <div className="h-full p-5" role="status" aria-label="Carregando flow"><div className="brand-skeleton h-full rounded-xl" /></div>
            : error ? <div role="alert" className="p-5 text-sm text-[#ff9186]">{error}</div>
            : <ReactFlow<PipelineDraftNode, Edge>
                nodes={nodes}
                edges={edges}
                nodeTypes={pipelineNodeTypes}
                edgeTypes={pipelineEdgeTypes}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                onNodeClick={(_, node) => { setSelectedId(node.id); setPanel("inspector"); }}
                onPaneClick={() => { setSelectedId(null); setPanel(null); }}
                connectionLineType={ConnectionLineType.Bezier}
                connectionLineStyle={edgeStyle}
                defaultEdgeOptions={{ type: "pipeline" }}
              ><Background color="#393a43" gap={24} size={1} /><Controls showInteractive={false} /></ReactFlow>}
          {feedback && <div role={feedback.ok ? "status" : "alert"} className={"absolute bottom-4 left-4 z-20 max-w-md rounded-lg border px-3 py-2 text-xs shadow-xl " + (feedback.ok ? "border-[#8cd7ae]/40 bg-[#1d3028] text-[#b8e8cc]" : "border-[#ff9186]/40 bg-[#382321] text-[#ffd0ca]")}>{feedback.text}</div>}
        </div>
        {panel && <button type="button" className="absolute inset-0 z-10 cursor-default" aria-label="Fechar painel lateral" onClick={() => setPanel(null)} />}
        <button type="button" onClick={() => setPanel((current) => current === "catalog" ? null : "catalog")} aria-label="Adicionar etapa" title="Adicionar etapa" className="absolute right-4 top-4 z-30 flex size-11 items-center justify-center rounded-xl bg-[#ffb03f] text-[#242326] shadow-[0_7px_20px_rgba(0,0,0,0.32)] transition hover:bg-[#ffc16a]"><Plus className="size-5" /></button>
        {panel && <aside className="absolute bottom-4 right-4 top-16 z-20 w-[min(20rem,calc(100vw-6rem))] overflow-hidden rounded-xl border border-white/15 bg-[#1f2025] shadow-[-14px_16px_45px_rgba(0,0,0,0.38)]" aria-label={panel === "catalog" ? "Adicionar elementos" : "Configurar etapa"}>
          {panel === "catalog" ? <PipelineNodeCatalog onAdd={startNewNode} /> : <PipelineNodeInspector data={selected?.data ?? null} onChange={updateSelected} onClose={() => setPanel(null)} />}
        </aside>}
      </section>
      <Dialog open={newDraft !== null} onOpenChange={(open) => { if (!open) { setNewDraft(null); setModalIssue(null); } }}>
        <DialogContent showCloseButton={false} className="flex h-[min(76vh,42rem)] w-[min(34rem,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden border-white/15 bg-[#1e1f23] p-0 text-[#f5f0e7]">
          <DialogTitle className="sr-only">Configurar nova etapa</DialogTitle>
          <DialogDescription className="sr-only">Preencha os campos e salve para inserir a etapa no flow.</DialogDescription>
          <div className="min-h-0 flex-1">
            <PipelineNodeInspector data={newDraft} onChange={(data) => { setNewDraft(data); setModalIssue(null); }} onClose={() => { setNewDraft(null); setModalIssue(null); }} />
          </div>
          <div className="shrink-0 border-t border-white/10 bg-[#202126] px-4 py-3">
            {modalIssue && <p role="alert" className="mb-2 text-xs text-[#ffb3aa]">{modalIssue}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setNewDraft(null); setModalIssue(null); }} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7] hover:bg-white/10">Cancelar</button>
              <button type="button" onClick={saveNewNode} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] hover:bg-[#ffc16a]">Salvar e adicionar</button>
            </div>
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
