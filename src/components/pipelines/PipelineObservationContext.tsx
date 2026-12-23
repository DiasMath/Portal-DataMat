"use client";

import { createContext } from "react";
import type { JobObservation } from "./flow-observation";

export const PipelineObservationContext = createContext<ReadonlyMap<string, JobObservation>>(new Map());
