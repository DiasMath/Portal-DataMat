import type { DemoFlowResponse, JobTiming, PipelineOverviewResponse, PipelineRun } from "@/lib/pipelines/types";

export type JobTimingView = JobTiming;
export type RunView = PipelineRun;
export type OverviewView = PipelineOverviewResponse;
export type DemoFlowView = DemoFlowResponse;

export function runSourceLabel(source: PipelineRun["source"] | string): string {
  switch (source) {
    case "manual": return "Carga manual";
    case "scheduled": return "Carga agendada";
    case "simulation": return "Simulação";
    case "observed": return "Observada no log";
    default: return "Origem não identificada";
  }
}

export function etlLabel(run: Pick<PipelineRun, "status" | "verification">, simulated = false): string {
  if (simulated) return "Exemplo";
  switch (run.verification?.etl.status) {
    case "success": return "Concluído · confirmado no banco";
    case "failed": return "Falhou · confirmado no banco";
    case "partial": return "Parcial · confirmado no banco";
    default: return run.status === "running" ? "Em andamento · observado no log" : "Não confirmado · observado no log";
  }
}

export function gatewayLabel(run: Pick<PipelineRun, "status" | "verification">, simulated = false): string {
  if (simulated) return "Exemplo";
  switch (run.verification?.gateway.status) {
    case "success": return "Concluído · confirmado no banco";
    case "failed": return "Falhou · confirmado no banco";
    case "not_configured": return "Não configurado";
    default: return "Não confirmado";
  }
}

export function runStatusLabel(run: Pick<PipelineRun, "status" | "verification">, simulated = false): string {
  if (simulated) return statusLabel(run.status);
  if (run.verification?.etl.status === "success") return "ETL concluído · confirmado";
  if (run.verification?.etl.status === "failed") return "Falha de ETL confirmada";
  if (run.verification?.etl.status === "partial") return "ETL parcial";
  if (run.status === "failed") return "Falha observada no log";
  if (run.status === "running") return "Em execução · log";
  return "Não confirmado";
}

export function ambiguousRunNotice(count?: number): string | null {
  if (!count || count < 1) return null;
  return `${count} ${count === 1 ? "início ambíguo" : "inícios ambíguos"}; as execuções correspondentes foram omitidas do histórico. Consulte os logs de origem.`;
}

export function formatDate(value?: string | null): string {
  if (!value) return "Não disponível";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Não disponível"
    : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export function formatDuration(value?: number | null): string {
  if (value == null || !Number.isFinite(value) || value < 0) return "Não disponível";
  const roundedTenths = Math.round(value * 10);
  if (roundedTenths < 600) return `${(roundedTenths / 10).toFixed(1)} s`;
  const wholeSeconds = Math.round(value);
  const hours = Math.floor(wholeSeconds / 3600);
  if (hours > 0) return `${hours} h ${Math.floor((wholeSeconds % 3600) / 60)} min ${wholeSeconds % 60} s`;
  const minutes = Math.floor(wholeSeconds / 60);
  const seconds = wholeSeconds % 60;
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
