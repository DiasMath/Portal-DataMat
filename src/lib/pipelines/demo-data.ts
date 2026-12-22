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
    name: "Fluxo de demonstração",
    nodes: [
      { id: "source", label: "API fictícia", kind: "source", status: "success" },
      { id: "orders", label: "Extrair pedidos", kind: "job", status: "success" },
      { id: "items", label: "Extrair itens", kind: "job", status: "success" },
      { id: "customers", label: "Extrair clientes", kind: "job", status: "success" },
      { id: "inventory", label: "Extrair estoque", kind: "job", status: "success" },
      { id: "procedure", label: "Atualizar DW", kind: "procedure", status: "success" },
      { id: "refresh", label: "Atualizar Power BI", kind: "refresh", status: "success" },
      { id: "alert", label: "Aviso de conclusão", kind: "alert", status: "success" },
    ],
    edges: [
      { source: "source", target: "orders" },
      { source: "source", target: "items" },
      { source: "source", target: "customers" },
      { source: "source", target: "inventory" },
      { source: "orders", target: "procedure" },
      { source: "items", target: "procedure" },
      { source: "customers", target: "procedure" },
      { source: "inventory", target: "procedure" },
      { source: "procedure", target: "refresh" },
      { source: "refresh", target: "alert" },
    ],
  },
};
