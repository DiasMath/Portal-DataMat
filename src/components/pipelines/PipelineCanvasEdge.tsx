"use client";

import { BaseEdge, getBezierPath, type Edge, type EdgeProps } from "@xyflow/react";

export type PipelineDraftEdge = Edge<Record<string, never>, "pipeline">;

export function PipelineCanvasEdge({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, style }: EdgeProps<PipelineDraftEdge>) {
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: 0.42 });
  return <BaseEdge path={path} style={{ stroke: selected ? "#ffb03f" : "#8b929d", strokeWidth: selected ? 2.8 : 2.3, ...style }} />;
}

export const pipelineEdgeTypes = { pipeline: PipelineCanvasEdge };
