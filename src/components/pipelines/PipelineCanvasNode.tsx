"use client";

import { useContext } from "react";
import { Check, LoaderCircle, Minus, X } from "lucide-react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { nodeCatalog } from "./PipelineNodeCatalog";
import type { DraftNodeData } from "./PipelineNodeInspector";
import { PipelineSimulationContext } from "./PipelineSimulationContext";
import { PipelineObservationContext } from "./PipelineObservationContext";
import { PipelineLocalRunContext } from "./PipelineLocalRunContext";
import { formatDuration } from "./model";

export type PipelineDraftNode = Node<DraftNodeData, "pipeline">;

const accent: Record<DraftNodeData["kind"], { icon: string; handle: string }> = {
  schedule: { icon: "bg-[#ffcb79]/15 text-[#ffcb79]", handle: "#ffcb79" },
  source: { icon: "bg-[#87bedb]/15 text-[#87bedb]", handle: "#87bedb" },
  job: { icon: "bg-[#ffb03f]/15 text-[#ffb03f]", handle: "#ffb03f" },
  mapping: { icon: "bg-[#bda8f2]/15 text-[#bda8f2]", handle: "#bda8f2" },
  stg: { icon: "bg-[#8cd7ae]/15 text-[#8cd7ae]", handle: "#8cd7ae" },
  dw: { icon: "bg-[#6fb4ed]/15 text-[#6fb4ed]", handle: "#6fb4ed" },
  gateway: { icon: "bg-[#ffc16a]/15 text-[#ffc16a]", handle: "#ffc16a" },
  alert: { icon: "bg-[#f5a79c]/15 text-[#f5a79c]", handle: "#f5a79c" },
};
const observedStageNames = { extraction: "Extração", normalization: "Normalização", mapping: "Mapping", validation: "Validação", load: "Carga" };

export function PipelineCanvasNode({ id, data, selected }: NodeProps<PipelineDraftNode>) {
  const item = nodeCatalog.find((entry) => entry.kind === data.kind);
  const Icon = item?.icon;
  const tone = accent[data.kind];
  const simulated = useContext(PipelineSimulationContext).get(id);
  const observed = useContext(PipelineObservationContext).get(id);
  const localState = useContext(PipelineLocalRunContext).get(id);
  const localTone = localState === "running" ? "border-[#ffb03f] shadow-[0_0_0_4px_rgba(255,176,63,0.18)]"
    : localState === "finished" ? "border-[#8cd7ae] shadow-[0_0_0_4px_rgba(140,215,174,0.12)]"
    : localState === "failed" ? "border-[#ff9186] shadow-[0_0_0_4px_rgba(255,145,134,0.18)]" : null;
  const simulatedTone = simulated === "running" ? "border-[#ffb03f] shadow-[0_0_0_4px_rgba(255,176,63,0.18),0_10px_25px_rgba(0,0,0,0.3)]"
    : simulated === "success" ? "border-[#8cd7ae] shadow-[0_0_0_4px_rgba(140,215,174,0.12),0_10px_25px_rgba(0,0,0,0.3)]"
      : simulated === "failed" ? "border-[#ff9186] shadow-[0_0_0_4px_rgba(255,145,134,0.18),0_10px_25px_rgba(0,0,0,0.3)]"
        : simulated === "skipped" ? "border-[#8b929d]" : null;
  const observedTone = observed ? "border-dashed border-[#8b929d]/65" : null;
  const observedLabel = observed?.lastStageStarted ? `${observedStageNames[observed.lastStageStarted.stage]} iniciada`
    : observed?.status === "success" ? "Fim no log" : observed?.status === "failed" ? "Falha no log" : "Estado incerto";
  return (
    <div className="group relative flex w-[7rem] flex-col items-center text-center">
      <div className={`relative flex size-[4.5rem] items-center justify-center rounded-[1.1rem] border bg-[#292b31] shadow-[0_10px_25px_rgba(0,0,0,0.28)] transition-[border-color,box-shadow,transform] duration-150 group-hover:-translate-y-0.5 ${localTone ?? simulatedTone ?? (selected ? "border-[#ffb03f] shadow-[0_0_0_4px_rgba(255,176,63,0.15),0_10px_25px_rgba(0,0,0,0.3)]" : observedTone ?? "border-white/30 group-hover:border-[#ffb03f]/65")}`}>
        <Handle type="target" position={Position.Left} className="!size-3 !border-[3px] !border-[#292b31]" style={{ background: tone.handle, left: -7 }} />
        {Icon && <span className={`flex size-10 items-center justify-center rounded-xl ${tone.icon}`}><Icon className="size-5" aria-hidden="true" /></span>}
        <Handle type="source" position={Position.Right} className="!size-3 !border-[3px] !border-[#292b31]" style={{ background: tone.handle, right: -7 }} />
        {simulated && <span title={`Simulação: ${simulated === "running" ? "em andamento" : simulated === "success" ? "etapa concluída" : simulated === "failed" ? "etapa com falha" : "etapa não executada"}`} className={`absolute -right-2 -top-2 flex size-5 items-center justify-center rounded-full border-2 border-[#292b31] ${simulated === "success" ? "bg-[#8cd7ae] text-[#183124]" : simulated === "failed" ? "bg-[#ff9186] text-[#391d1d]" : simulated === "running" ? "bg-[#ffb03f] text-[#292117]" : "bg-[#8b929d] text-[#202126]"}`}>
          {simulated === "success" ? <Check className="size-3" /> : simulated === "failed" ? <X className="size-3" /> : simulated === "running" ? <LoaderCircle className="size-3 animate-spin" /> : <Minus className="size-3" />}
        </span>}
        {localState && <span title={`Leitura local da amostra: ${localState === "running" ? "job iniciado" : localState === "finished" ? "job encerrado" : "job falhou"}`} className={`absolute -left-2 -top-2 flex size-5 items-center justify-center rounded-full border-2 border-[#292b31] ${localState === "running" ? "bg-[#ffb03f] text-[#292117]" : localState === "finished" ? "bg-[#8cd7ae] text-[#183124]" : "bg-[#ff9186] text-[#391d1d]"}`}>{localState === "running" ? <LoaderCircle className="size-3 animate-spin" /> : localState === "finished" ? <Check className="size-3" /> : <X className="size-3" />}</span>}
      </div>
      <p className="mt-2 w-full truncate text-[.6875rem] font-medium text-[#aaa8a3]">{item?.label ?? data.kind}</p>
      <p className="w-full truncate text-xs font-semibold text-[#f5f0e7]" title={data.label}>{data.label}</p>
      {localState && <span className={`max-w-full truncate rounded border px-1 text-[.5rem] font-medium leading-3 ${localState === "failed" ? "border-[#ff9186]/40 text-[#ffb3aa]" : localState === "finished" ? "border-[#8cd7ae]/40 text-[#a9e5c2]" : "border-[#ffb03f]/40 text-[#ffcb79]"}`}>Amostra · {localState === "running" ? "iniciada" : localState === "finished" ? "encerrada" : "falhou"}</span>}
      {observed && !simulated && !localState && <span title={observed.lastStageStarted
        ? `Último marcador do log: ${observedLabel} em ${observed.lastStageStarted.startedAt}. Isso não comprova que o processo segue ativo.`
        : `Somente evidência do log; não confirma o ETL. ${observedLabel}.${observed.totalSeconds !== null ? ` Tempo ${observed.confidence === "measured" ? "medido" : "derivado"}: ${formatDuration(observed.totalSeconds)}.` : " Tempo indisponível."}`}
      className={`max-w-full truncate rounded border px-1 text-[.5rem] font-medium leading-3 ${observed.lastStageStarted ? "border-[#ffb03f]/35 text-[#ffcb79]" : "border-white/20 text-[#d2cec7]"}`}>{observedLabel}{observed.totalSeconds !== null ? ` · ${formatDuration(observed.totalSeconds)}` : ""}</span>}
    </div>
  );
}

export const pipelineNodeTypes = { pipeline: PipelineCanvasNode };
