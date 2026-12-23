"use client";

import { createContext, useContext, useState } from "react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type Edge, type EdgeProps } from "@xyflow/react";
import { Plus } from "lucide-react";

export type PipelineDraftEdge = Edge<Record<string, never>, "pipeline">;
export const PipelineEdgeInsertContext = createContext<((edgeId: string) => void) | null>(null);

export function PipelineCanvasEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, style }: EdgeProps<PipelineDraftEdge>) {
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: 0.42 });
  const [hovered, setHovered] = useState(false);
  const onInsert = useContext(PipelineEdgeInsertContext);
  return <>
    <g onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      <BaseEdge path={path} interactionWidth={28} style={{ stroke: selected || hovered ? "#ffb03f" : "#8b929d", strokeWidth: selected || hovered ? 2.8 : 2.3, ...style }} />
    </g>
    {onInsert && <EdgeLabelRenderer>
      <button
        type="button"
        aria-label="Inserir etapa nesta conexão"
        title="Inserir etapa nesta conexão"
        onClick={(event) => { event.stopPropagation(); onInsert(id); }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: "all" }}
        className={`absolute left-0 top-0 z-10 flex size-6 items-center justify-center rounded-full border bg-[#24252b] text-[#ffb03f] shadow-[0_3px_10px_rgba(0,0,0,0.35)] transition-opacity duration-150 focus-visible:opacity-100 ${selected || hovered ? "border-[#ffb03f] opacity-100" : "border-white/25 opacity-0"}`}
      ><Plus className="size-3.5" /></button>
    </EdgeLabelRenderer>}
  </>;
}

export const pipelineEdgeTypes = { pipeline: PipelineCanvasEdge };
