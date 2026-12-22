"use client";

import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import Link from "next/link";
import { ArrowLeft, CircleCheck, FlaskConical, GripVertical, Plus, RotateCcw } from "lucide-react";
import {
  addEdge,
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { DemoFlowView } from "./model";
import { DemoSetupForm } from "./DemoSetupForm";

type DemoNode = Node<{ label: string; kind: string }>;

const nodeStyle = {
  background: "#242326",
  color: "#f5f0e7",
  border: "1px solid rgba(255, 176, 63, 0.4)",
  borderRadius: "12px",
  padding: "8px 12px",
  minWidth: "180px",
  fontSize: "13px",
  fontWeight: 600,
};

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

function validateGraph(nodes: DemoNode[], edges: Edge[]): string | null {
  if (!nodes.length) return "Adicione pelo menos uma etapa.";
  if (nodes.some((node) => !node.data.label.trim())) return "Todas as etapas precisam ter nome.";
  const kinds = new Set(nodes.map((node) => node.data.kind));
  if (!kinds.has("source") || !kinds.has("job") || !kinds.has("procedure")) {
    return "O flow precisa de fonte, pelo menos um job e uma procedure.";
  }
  const ids = new Set(nodes.map((node) => node.id));
  if (edges.some((edge) => !ids.has(edge.source) || !ids.has(edge.target))) return "Há uma ligação com etapa inexistente.";
  if (edges.some((edge) => edge.source === edge.target || createsCycle(edges.filter((item) => item.id !== edge.id), edge.source, edge.target))) {
    return "O flow contém um ciclo ou uma autoligação.";
  }
  const connected = new Set<string>();
  for (const edge of edges) { connected.add(edge.source); connected.add(edge.target); }
  if (nodes.length > 1 && nodes.some((node) => !connected.has(node.id))) return "Conecte todas as etapas do flow.";
  const sources = nodes.filter((node) => node.data.kind === "source").map((node) => node.id);
  const reachable = new Set(sources);
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of edges) {
      if (reachable.has(edge.source) && !reachable.has(edge.target)) { reachable.add(edge.target); changed = true; }
    }
  }
  if (nodes.some((node) => !reachable.has(node.id))) return "Todas as etapas devem ser alcançáveis a partir de uma fonte.";
  return null;
}

function DemoEditor() {
  const [nodes, setNodes, onNodesChange] = useNodesState<DemoNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { screenToFlowPosition, fitView } = useReactFlow<DemoNode, Edge>();

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/pipelines/demo", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(`Não foi possível carregar o laboratório (HTTP ${response.status}).`);
        const data: DemoFlowView = await response.json();
        if (data.mode !== "demo" || !data.flow || !Array.isArray(data.flow.nodes)) throw new Error("Resposta inválida do laboratório.");
        setNodes(data.flow.nodes.map((item, index) => ({
          id: item.id,
          position: { x: 70 + (index % 3) * 250, y: 90 + Math.floor(index / 3) * 170 },
          data: { label: item.label, kind: item.kind },
          style: nodeStyle,
        })));
        setEdges(data.flow.edges.map((item, index) => ({
          id: `demo-edge-${index}`,
          source: item.source,
          target: item.target,
          animated: false,
          style: { stroke: "#b9b6b1", strokeWidth: 2 },
        })));
        requestAnimationFrame(() => fitView({ padding: 0.25, duration: 250 }));
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Falha ao carregar o laboratório.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [setNodes, setEdges, fitView]);

  const selected = useMemo(() => nodes.find((node) => node.id === selectedId), [nodes, selectedId]);
  const onConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target) return;
    if (connection.source === connection.target || createsCycle(edges, connection.source, connection.target)) {
      setFeedback("Ligação recusada: o flow não pode conter ciclos nem autoligações.");
      return;
    }
    if (edges.some((edge) => edge.source === connection.source && edge.target === connection.target)) {
      setFeedback("Essa ligação já existe.");
      return;
    }
    setEdges((current) => addEdge({ ...connection, style: { stroke: "#ffb03f", strokeWidth: 2 } }, current));
    setFeedback(null);
  }, [edges, setEdges]);
  const onDragStart = (event: DragEvent<HTMLButtonElement>) => {
    event.dataTransfer.setData("application/datamat-pipeline-node", "job");
    event.dataTransfer.effectAllowed = "move";
  };
  const onDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const kind = event.dataTransfer.getData("application/datamat-pipeline-node");
    if (kind !== "job") return;
    const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const id = `demo-job-${crypto.randomUUID()}`;
    setNodes((current) => [...current, { id, position, data: { label: "Novo job", kind }, style: nodeStyle }]);
    setSelectedId(id);
    setFeedback(null);
  }, [screenToFlowPosition, setNodes]);
  const updateName = (name: string) => {
    if (!selectedId) return;
    setNodes((current) => current.map((node) => node.id === selectedId ? { ...node, data: { ...node.data, label: name } } : node));
    setFeedback(null);
  };
  const validate = () => {
    const validationError = validateGraph(nodes, edges);
    if (validationError) { setFeedback(validationError); return; }
    setFeedback(`Simulação válida: ${nodes.length} etapa(s) e ${edges.length} ligação(ões). Nenhum arquivo ou serviço real foi alterado.`);
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-4 xl:grid-cols-[13rem_minmax(0,1fr)_17rem]">
        <aside className="brand-admin-panel p-4" aria-label="Paleta de etapas">
          <p className="brand-admin-section-kicker">PALETA</p>
          <h2 className="mt-1 text-base font-semibold">Etapas</h2>
          <p className="mt-2 text-xs leading-relaxed text-[#b9b6b1]">Arraste um job para o canvas. Tudo nesta tela é simulado.</p>
          <button draggable onDragStart={onDragStart} className="mt-5 flex w-full items-center gap-2 rounded-xl border border-[#ffb03f]/30 bg-[#ffb03f]/10 p-3 text-left text-sm font-medium text-[#f5f0e7] hover:border-[#ffb03f]"><GripVertical className="size-4 text-[#ffb03f]" /><Plus className="size-4" />Job de extração</button>
          <p className="mt-5 text-xs text-[#b9b6b1]">Conecte as alças dos nós para desenhar a sequência. A publicação real não está disponível nesta fase.</p>
        </aside>
        <section className="brand-admin-panel min-w-0 overflow-hidden" aria-label="Canvas do flow">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3"><div><p className="brand-admin-section-kicker">CANVAS</p><h2 className="text-base font-semibold">Fluxo de demonstração</h2></div><span className="rounded-full border border-[#87bedb]/30 bg-[#87bedb]/10 px-3 py-1 text-xs font-semibold text-[#87bedb]">SIMULAÇÃO</span></div>
          <div className="h-[28rem] bg-[#1b1b20] md:h-[34rem]" onDrop={onDrop} onDragOver={(event) => event.preventDefault()}>
            {loading ? <div className="p-5" role="status"><div className="brand-skeleton h-full min-h-60 w-full rounded-xl" /></div>
              : error ? <div role="alert" className="p-5 text-sm text-[#ff9186]">{error}</div>
              : <ReactFlow nodes={nodes} edges={edges} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} onNodeClick={(_, node) => setSelectedId(node.id)} fitView defaultEdgeOptions={{ style: { stroke: "#b9b6b1" } }}><Background color="#34343b" gap={20} size={1} /><Controls showInteractive={false} /></ReactFlow>}
          </div>
        </section>
        <aside className="brand-admin-panel p-4" aria-label="Propriedades da etapa">
          <p className="brand-admin-section-kicker">PROPRIEDADES</p>
          <h2 className="mt-1 text-base font-semibold">{selected ? "Job selecionado" : "Selecione um job"}</h2>
          {selected ? <div className="mt-5 space-y-4"><div><label htmlFor="demo-job-name" className="mb-1.5 block text-xs font-medium text-[#b9b6b1]">Nome do job</label><input id="demo-job-name" value={selected.data.label} onChange={(event) => updateName(event.target.value)} className="w-full rounded-lg border border-white/20 bg-[#1b1b20] px-3 py-2 text-sm text-[#f5f0e7] focus:border-[#ffb03f] focus:outline-none" /></div><p className="rounded-lg bg-[#1b1b20] p-3 text-xs text-[#b9b6b1]">Tipo: {selected.data.kind}. A configuração de fonte e mapping virá nas próximas telas da demo.</p></div> : <p className="mt-3 text-xs leading-relaxed text-[#b9b6b1]">Clique em um nó para editar seu nome. Há também uma lista abaixo do canvas para navegar sem usar o grafo.</p>}
        </aside>
      </div>
      <section className="brand-admin-panel p-4" aria-label="Lista de etapas">
        <h2 className="text-base font-semibold">Etapas do flow</h2>
        <div className="mt-3 flex flex-wrap gap-2">{nodes.length ? nodes.map((node) => <button key={node.id} onClick={() => setSelectedId(node.id)} className={`rounded-lg border px-3 py-2 text-xs ${selectedId === node.id ? "border-[#ffb03f] bg-[#ffb03f]/10" : "border-white/15 hover:border-[#ffb03f]/50"}`}>{node.data.label}</button>) : <p className="text-xs text-[#b9b6b1]">Nenhuma etapa carregada.</p>}</div>
      </section>
      <div className="flex flex-wrap items-center gap-3"><button onClick={validate} disabled={loading || !!error} className="inline-flex items-center gap-2 rounded-xl bg-[#ffb03f] px-4 py-2 text-sm font-semibold text-[#242326] disabled:opacity-50"><CircleCheck className="size-4" />Validar simulação</button><button onClick={() => window.location.reload()} className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-4 py-2 text-sm hover:border-[#ffb03f]"><RotateCcw className="size-4" />Recomeçar</button>{feedback && <p role="status" className="text-sm text-[#f5f0e7]">{feedback}</p>}</div>
    </div>
  );
}

export function PipelinesDemo() {
  return <main className="brand-page min-h-screen px-4 pb-12 pt-20 md:px-7 md:pt-24"><div className="space-y-5"><Link href="/pipelines" className="inline-flex items-center gap-2 text-sm text-[#b9b6b1] hover:text-[#ffb03f]"><ArrowLeft className="size-4" />Voltar a Pipelines</Link><header className="brand-admin-hero"><div className="relative z-10 max-w-3xl"><p className="brand-admin-eyebrow">LABORATÓRIO · SIMULAÇÃO ISOLADA</p><h1 className="mt-3 text-3xl font-semibold text-[#f5f0e7]">Editor visual de flows</h1><p className="mt-3 text-sm leading-relaxed text-[#b9b6b1]">Experimente cliente, fonte, job, mapping e ligações com dados fictícios. Esta área não executa cargas nem grava arquivos no _PY.</p></div><span className="brand-admin-hero-mark" aria-hidden="true" /></header><DemoSetupForm /><ReactFlowProvider><DemoEditor /></ReactFlowProvider><p className="flex items-start gap-2 text-xs text-[#b9b6b1]"><FlaskConical className="size-4 shrink-0 text-[#87bedb]" />O cadastro e o canvas são rascunhos locais independentes nesta etapa. Validações de conexão real, descoberta de tabelas e agenda virão antes de qualquer publicação.</p></div></main>;
}
