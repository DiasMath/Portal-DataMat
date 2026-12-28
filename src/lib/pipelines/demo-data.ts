import type {
  DemoFlowResponse,
  JobTiming,
  PipelineOverviewResponse,
  PipelineRun,
} from "./types";

// Dataset estritamente fictício. Nunca representa a carga ou o estado da ponte real.
const demoJobs: Array<{ id: string; name: string; start: number; duration: number; extract: number }> = [
  { id: "orders", name: "Extrair pedidos", start: 0, duration: 124, extract: 101 },
  { id: "items", name: "Extrair itens", start: 124, duration: 188, extract: 162 },
  { id: "customers", name: "Extrair clientes", start: 312, duration: 72, extract: 57 },
  { id: "inventory", name: "Extrair estoque", start: 384, duration: 94, extract: 71 },
];

export function createDemoOverview(now = new Date()): PipelineOverviewResponse {
  const start = now.getTime() - 12 * 60 * 1000;
  const stamp = (offsetSeconds: number) => new Date(start + offsetSeconds * 1000).toISOString();
  const jobs: JobTiming[] = demoJobs.map((job) => ({
    id: job.id,
    name: job.name,
    status: "success",
    startedAt: stamp(job.start),
    endedAt: stamp(job.start + job.duration),
    totalSeconds: job.duration,
    extractSeconds: job.extract,
    confidence: "measured",
  }));
  const run: PipelineRun = {
    id: "demo-run-001",
    tenantId: "DEMO_ISOLADA",
    source: "simulation",
    status: "success",
    startedAt: stamp(0),
    endedAt: stamp(502),
    jobs,
  };
  return {
    mode: "demo",
    simulated: true,
    updatedAt: now.toISOString(),
    tenants: [{
      id: "DEMO_ISOLADA",
      name: "Cliente de demonstração",
      agentStatus: "simulated",
      nextScheduledAt: null,
      lastRun: run,
    }],
  };
}

export const demoFlow: DemoFlowResponse = {
  mode: "demo",
  simulated: true,
  tenantId: "DEMO_ISOLADA",
  flow: {
    id: "demo-flow",
    name: "Flow de exemplo",
    nodes: [
      { id: "source", label: "API REST", kind: "source", status: "success" },
      { id: "orders", label: "Extrair pedidos", kind: "job", status: "success" },
      { id: "mapping", label: "Mapear campos", kind: "mapping", status: "success" },
      { id: "stg", label: "Gravar STG", kind: "stg", status: "success" },
      { id: "dw", label: "Atualizar DW", kind: "dw", status: "success" },
      { id: "gateway", label: "Atualizar Power BI", kind: "gateway", status: "success" },
      { id: "alert", label: "Aviso de conclusão", kind: "alert", status: "success" },
    ],
    edges: [
      { source: "source", target: "orders" },
      { source: "orders", target: "mapping" },
      { source: "mapping", target: "stg" },
      { source: "stg", target: "dw" },
      { source: "dw", target: "gateway" },
      { source: "gateway", target: "alert" },
    ],
  },
};
