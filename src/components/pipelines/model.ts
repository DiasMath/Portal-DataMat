import type { DemoFlowResponse, JobTiming, PipelineOverviewResponse, PipelineRun } from "@/lib/pipelines/types";

export type JobTimingView = JobTiming;
export type RunView = PipelineRun;
export type OverviewView = PipelineOverviewResponse;
export type DemoFlowView = DemoFlowResponse;

export function formatDate(value?: string | null): string {
  if (!value) return "Não disponível";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Não disponível"
    : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export function formatDuration(value?: number | null): string {
  if (value == null || !Number.isFinite(value)) return "Não disponível";
  if (value < 60) return `${value.toFixed(1)} s`;
  const minutes = Math.floor(value / 60);
  const seconds = Math.round(value % 60);
  return `${minutes} min ${seconds} s`;
}

export function statusLabel(status: string): string {
  switch (status) {
    case "success": return "Concluída";
    case "failed": return "Falhou";
    case "running": return "Em execução";
    case "pending": return "Pendente";
    case "offline": return "Desconectada";
    case "online": return "Conectada";
    default: return "Não confirmado";
  }
}
