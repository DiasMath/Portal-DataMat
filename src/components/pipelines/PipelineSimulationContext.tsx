"use client";

import { createContext } from "react";

export type SimulatedNodeState = "running" | "success" | "failed" | "skipped";

export const PipelineSimulationContext = createContext<ReadonlyMap<string, SimulatedNodeState>>(new Map());
