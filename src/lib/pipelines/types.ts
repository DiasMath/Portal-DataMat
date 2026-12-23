export type PipelineStatus = "success" | "failed" | "running" | "pending" | "unknown";
export type TimingConfidence = "measured" | "derived" | "unknown";

export interface JobTiming {
  id: string;
  name: string;
  status: PipelineStatus;
  startedAt: string | null;
  endedAt: string | null;
  totalSeconds: number | null;
  extractSeconds: number | null;
  confidence: TimingConfidence;
  evidence?: "log_observed" | "ambiguous";
  lastStageStarted?: { stage: JobStageTiming["stage"]; startedAt: string } | null;
  stages?: JobStageTiming[];
}

export interface JobStageTiming {
  stage: "extraction" | "normalization" | "mapping" | "validation" | "load";
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  basis: "measured" | "log_timestamps";
}

export interface PipelineRun {
  id: string;
  tenantId: string;
  source: "scheduled" | "manual" | "simulation" | "observed";
  status: PipelineStatus;
  startedAt: string;
  endedAt: string | null;
  jobs: JobTiming[];
  evidence?: "log_observed" | "ambiguous";
  verification?: PipelineRunVerification;
}

export interface PipelineRunVerification {
  source: "execution_logger_readonly";
  executionId: number;
  timeZone: string;
  windowSeconds: 180;
  dbStartedAt: string;
  dbFinishedAt: string | null;
  etl: { status: "success" | "failed" | "partial" | "unknown"; evidence: "execution_logger" | "execution_not_terminal" | "terminal_status_without_valid_end" };
  gateway: { status: "success" | "failed" | "not_configured" | "unknown"; evidence: "execution_logger" | "gateway_not_confirmed" };
  inconsistent: boolean;
  verifiedAt: string;
}

export interface PipelineTenantOverview {
  id: string;
  name: string;
  agentStatus: "online" | "offline" | "simulated";
  monitoringEnabled?: boolean;
  nextScheduledAt: string | null;
  lastRun: PipelineRun | null;
  ambiguousRunCount?: number;
}

export interface PipelineOverviewResponse {
  mode: "demo" | "unavailable" | "live";
  simulated: boolean;
  updatedAt: string;
  tenants: PipelineTenantOverview[];
}

export interface DemoFlowNode {
  id: string;
  label: string;
  kind: "source" | "job" | "mapping" | "stg" | "dw" | "gateway" | "alert";
  status: PipelineStatus;
}

export interface DemoFlowEdge {
  source: string;
  target: string;
}

export interface DemoFlowResponse {
  mode: "demo";
  simulated: true;
  tenantId: string;
  flow: {
    id: string;
    name: string;
    nodes: DemoFlowNode[];
    edges: DemoFlowEdge[];
  };
}
