"use client";

import { AlertTriangle, Check, Clock3, LoaderCircle, Play, RotateCcw, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

export type SimulationScenario = "success" | "extract_error" | "mapping_error" | "procedure_error" | "gateway_error";
export type SimulatedRunNode = {
  nodeId: string;
  kind: string;
  label: string;
  status: "success" | "failed" | "skipped";
  startOffsetMs: number;
  durationMs: number;
  recordsIn: number;
  recordsOut: number;
  errorCode?: string;
};
export type SimulatedRun = {
  id: string;
  tenantId: "DEMO_ISOLADA";
  flowId: string;
  flowRevision: number;
  flowName: string;
  scenario: SimulationScenario;
  status: "success" | "failed";
  createdAt: string;
  startedAt: string;
  endedAt: string;
  totalDurationMs: number;
  recordsRead: number;
  recordsWritten: number;
  nodes: SimulatedRunNode[];
};
export type SimulatedRunSummary = Pick<SimulatedRun, "id" | "flowId" | "flowRevision" | "flowName" | "scenario" | "status" | "startedAt" | "endedAt" | "totalDurationMs">;

export const scenarioOptions: Array<{ id: SimulationScenario; label: string; description: string; requires?: string }> = [
  { id: "success", label: "Tudo conclui", description: "Percorre todas as etapas com contagens e tempos de exemplo." },
  { id: "extract_error", label: "Falha na extração", description: "Interrompe no primeiro job.", requires: "job" },
  { id: "mapping_error", label: "Falha no mapping", description: "Interrompe no primeiro mapping.", requires: "mapping" },
  { id: "procedure_error", label: "Falha na procedure", description: "Interrompe na primeira etapa DW.", requires: "dw" },
  { id: "gateway_error", label: "Falha no refresh", description: "Interrompe na primeira etapa Gateway.", requires: "gateway" },
];

export function simulationScenarioLabel(scenario: SimulationScenario): string {
  return scenarioOptions.find((item) => item.id === scenario)?.label ?? scenario;
}

export function SimulationSetupDialog({ open, flowName, availableKinds, scenario, onScenario, busy, issue, onClose, onRun }: {
  open: boolean;
  flowName: string;
  availableKinds: ReadonlySet<string>;
  scenario: SimulationScenario;
  onScenario: (value: SimulationScenario) => void;
  busy: boolean;
  issue: string | null;
  onClose: () => void;
  onRun: () => void;
}) {
  return <Dialog open={open} onOpenChange={(value) => { if (!value && !busy) onClose(); }}>
    <DialogContent showCloseButton={false} className="max-h-[min(82vh,42rem)] max-w-lg overflow-y-auto border-white/15 bg-[#202126] text-[#f5f0e7]">
      <DialogTitle>Simular execução</DialogTitle>
      <DialogDescription className="text-sm text-[#b9b6b1]">Escolha o que deve acontecer com <strong className="font-semibold text-[#f5f0e7]">{flowName}</strong>. Esta execução usa apenas dados fictícios e não acessa o pipeline real.</DialogDescription>
      <fieldset className="grid gap-2" disabled={busy}>
        <legend className="mb-2 text-xs font-semibold uppercase tracking-[.12em] text-[#ffb03f]">Cenário de teste</legend>
        {scenarioOptions.map((item) => {
          const enabled = !item.requires || availableKinds.has(item.requires);
          return <label key={item.id} className={`flex cursor-pointer gap-3 rounded-xl border px-3 py-3 transition-colors ${!enabled ? "cursor-not-allowed border-white/5 opacity-45" : scenario === item.id ? "border-[#ffb03f] bg-[#ffb03f]/10" : "border-white/15 hover:border-white/30"}`}>
            <input type="radio" name="simulation-scenario" value={item.id} checked={scenario === item.id} disabled={!enabled} onChange={() => onScenario(item.id)} className="mt-0.5 accent-[#ffb03f]" />
            <span><span className="block text-sm font-semibold">{item.label}</span><span className="mt-0.5 block text-xs text-[#b9b6b1]">{enabled ? item.description : `Adicione uma etapa ${item.requires} para usar este cenário.`}</span></span>
          </label>;
        })}
      </fieldset>
      {issue && <p role="alert" className="rounded-lg border border-[#ff9186]/30 bg-[#382321] px-3 py-2 text-xs text-[#ffd0ca]">{issue}</p>}
      <div className="flex justify-end gap-2 border-t border-white/10 pt-3">
        <button type="button" onClick={onClose} disabled={busy} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7] hover:bg-white/10 disabled:opacity-40">Cancelar</button>
        <button type="button" onClick={onRun} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] hover:bg-[#ffc16a] disabled:opacity-50">{busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}{busy ? "Preparando teste..." : "Executar simulação"}</button>
      </div>
    </DialogContent>
  </Dialog>;
}

function duration(milliseconds: number): string {
  return milliseconds < 1000 ? `${milliseconds} ms` : `${(milliseconds / 1000).toFixed(1)} s`;
}

export function SimulationResultPanel({ run, currentRevision, playbackTimeMs, playing, onClose, onReplay }: {
  run: SimulatedRun;
  currentRevision: number | null;
  playbackTimeMs: number;
  playing: boolean;
  onClose: () => void;
  onReplay: () => void;
}) {
  const failed = run.status === "failed";
  return <aside aria-label="Resultado da simulação" className="absolute bottom-4 left-4 z-20 flex max-h-[min(25rem,55vh)] w-[min(25rem,calc(100%-2rem))] flex-col overflow-hidden rounded-xl border border-white/15 bg-[#202126]/95 shadow-[0_18px_45px_rgba(0,0,0,0.48)] backdrop-blur-md">
    <div className="flex items-start justify-between gap-3 border-b border-white/10 px-4 py-3">
      <div className="min-w-0"><p className="text-[.625rem] font-semibold uppercase tracking-[.13em] text-[#ffb03f]">DADOS FICTÍCIOS · REV. {run.flowRevision}</p><h2 className="mt-0.5 text-sm font-semibold text-[#f5f0e7]">{playing ? "Reproduzindo simulação" : failed ? "Falha simulada" : "Simulação concluída"}</h2><p className="truncate text-xs text-[#b9b6b1]">{simulationScenarioLabel(run.scenario)}</p></div>
      <button type="button" onClick={onClose} aria-label="Fechar resultado da simulação" className="rounded-lg p-1 text-[#b9b6b1] hover:bg-white/10 hover:text-[#f5f0e7]"><X className="size-4" /></button>
    </div>
    <div className="grid grid-cols-3 gap-2 border-b border-white/10 px-4 py-3 text-center text-[.6875rem]"><div><span className="block text-[#96938e]">Duração modelo</span><strong className="text-[#f5f0e7]">{duration(run.totalDurationMs)}</strong></div><div><span className="block text-[#96938e]">Lidos</span><strong className="text-[#f5f0e7]">{run.recordsRead.toLocaleString("pt-BR")}</strong></div><div><span className="block text-[#96938e]">Gravados</span><strong className="text-[#f5f0e7]">{run.recordsWritten.toLocaleString("pt-BR")}</strong></div></div>
    <ol className="min-h-0 flex-1 overflow-y-auto px-3 py-2" aria-label="Etapas da simulação">{run.nodes.map((node, index) => {
      const exposed = playbackTimeMs >= node.startOffsetMs + node.durationMs;
      const current = playing && !exposed && playbackTimeMs >= node.startOffsetMs;
      return <li key={node.nodeId} className="flex items-start gap-2 rounded-lg px-2 py-1.5 text-xs text-[#d2cec7]">
        <span className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full ${!exposed && !current ? "bg-white/10 text-[#96938e]" : current ? "bg-[#ffb03f] text-[#242326]" : node.status === "success" ? "bg-[#8cd7ae] text-[#183124]" : node.status === "failed" ? "bg-[#ff9186] text-[#391d1d]" : "bg-[#8b929d] text-[#202126]"}`}>{current ? <LoaderCircle className="size-2.5 animate-spin" /> : exposed && node.status === "success" ? <Check className="size-2.5" /> : exposed && node.status === "failed" ? <X className="size-2.5" /> : <span className="text-[.55rem]">{index + 1}</span>}</span>
        <span className="min-w-0 flex-1"><span className="block truncate font-medium text-[#f5f0e7]" title={node.label}>{node.label}</span>{exposed && <span className="text-[.625rem] text-[#aaa8a3]">{node.status === "skipped" ? "Não executada" : node.status === "failed" ? `Falha de teste${node.errorCode ? ` · ${node.errorCode}` : ""}` : `${duration(node.durationMs)} · ${node.recordsIn.toLocaleString("pt-BR")} → ${node.recordsOut.toLocaleString("pt-BR")}`}</span>}</span>
      </li>;
    })}</ol>
    <div className="flex items-center justify-between gap-2 border-t border-white/10 px-4 py-2"><p className="text-[.625rem] text-[#96938e]">{run.flowRevision === currentRevision ? "Reprodução visual; tempo real não medido." : "Revisão antiga: o canvas atual pode ter mudado."}</p><button type="button" onClick={onReplay} disabled={playing || run.flowRevision !== currentRevision} title="Reproduzir etapas novamente" aria-label="Reproduzir etapas novamente" className="rounded-lg p-1 text-[#ffb03f] hover:bg-[#ffb03f]/10 disabled:opacity-40"><RotateCcw className="size-3.5" /></button></div>
  </aside>;
}

export function SimulationHistoryDialog({ open, runs, loading, issue, onClose, onRetry, onOpenRun }: {
  open: boolean;
  runs: SimulatedRunSummary[];
  loading: boolean;
  issue: string | null;
  onClose: () => void;
  onRetry: () => void;
  onOpenRun: (id: string) => void;
}) {
  return <Dialog open={open} onOpenChange={(value) => { if (!value) onClose(); }}>
    <DialogContent showCloseButton={false} className="flex max-h-[min(78vh,38rem)] max-w-lg flex-col border-white/15 bg-[#202126] text-[#f5f0e7]">
      <DialogTitle>Histórico de simulações</DialogTitle>
      <DialogDescription className="text-sm text-[#b9b6b1]">Até 50 resultados fictícios recentes deste flow.</DialogDescription>
      <div className="min-h-0 flex-1 overflow-y-auto">{loading ? <div role="status" className="flex items-center gap-2 p-5 text-sm text-[#b9b6b1]"><LoaderCircle className="size-4 animate-spin" />Carregando...</div>
        : issue ? <div role="alert" className="rounded-lg border border-[#ff9186]/30 p-4 text-sm text-[#ffd0ca]"><p>{issue}</p><button type="button" onClick={onRetry} className="mt-3 rounded-lg border border-[#ff9186]/40 px-3 py-1.5 text-xs">Tentar novamente</button></div>
          : runs.length === 0 ? <p className="p-5 text-sm text-[#b9b6b1]">Este flow ainda não tem simulações.</p>
            : <ul className="space-y-1">{runs.map((run) => <li key={run.id}><button type="button" onClick={() => onOpenRun(run.id)} className="flex w-full items-center gap-3 rounded-lg border border-transparent px-3 py-2 text-left hover:border-white/15 hover:bg-white/5">{run.status === "success" ? <Check className="size-4 shrink-0 text-[#8cd7ae]" /> : <AlertTriangle className="size-4 shrink-0 text-[#ff9186]" />}<span className="min-w-0 flex-1"><strong className="block truncate text-xs">{simulationScenarioLabel(run.scenario)}</strong><span className="block text-[.6875rem] text-[#aaa8a3]">{new Date(run.startedAt).toLocaleString("pt-BR")} · revisão {run.flowRevision}</span></span><span className="flex items-center gap-1 text-[.6875rem] text-[#aaa8a3]"><Clock3 className="size-3" />{duration(run.totalDurationMs)}</span></button></li>)}</ul>}
      </div>
      <div className="flex justify-end border-t border-white/10 pt-3"><button type="button" onClick={onClose} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7] hover:bg-white/10">Fechar</button></div>
    </DialogContent>
  </Dialog>;
}
