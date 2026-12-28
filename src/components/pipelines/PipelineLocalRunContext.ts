import { createContext } from "react";

export type LocalJobState = "running" | "finished" | "failed";
export const PipelineLocalRunContext = createContext<ReadonlyMap<string, LocalJobState>>(new Map());
