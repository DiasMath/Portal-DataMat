"use client";

import { useEffect, useState } from "react";
import { Activity, RefreshCcw } from "lucide-react";
import { formatDate, formatDuration } from "./model";

type Freshness = { state: "fresh" | "stale" | "unknown" | "missing"; receivedAt?: string | null; startedAt?: string | null; ageSeconds: number | null };
type Health = {
  tenantId: string;
  status: "unknown" | "no_snapshot" | "available" | "ambiguous";
  heartbeat: Freshness;
  runFreshness: Freshness;
  etlStatus: "success" | "failed" | "partial" | "unknown";
  durationCoverage: {
    catalogJobs: number;
    matchedJobs: number;
    jobsWithTotal: number;
    jobsWithExtraction: number;
    stageCounts: { extraction: number; normalization: number; mapping: number; validation: number; load: number };
  };
  slowestJobs: Array<{ id: string; name: string; totalSeconds: number; confidence: "measured" | "derived" | "unknown" }>;
};

function readError(payload: unknown, fallback: string) {
  return payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string" ? payload.error : fallback;
}

function freshnessLabel(state: Freshness["state"]) {
  return state === "fresh" ? "recente" : state === "stale" ? "antiga" : state === "missing" ? "sem registro" : "desconhecida";
}

function elapsed(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "tempo desconhecido";
  if (seconds < 60) return "há menos de 1 min";
  if (seconds < 3600) return `há ${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `há ${Math.floor(seconds / 3600)} h`;
  return `há ${Math.floor(seconds / 86400)} d`;
}

export function PipelinesHealth({ tenantId, simulated }: { tenantId: string | null; simulated: boolean }) {
  const [enabledTenants, setEnabledTenants] = useState<string[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [loadedHealth, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (simulated) return;
    const controller = new AbortController();
    async function listTenants() {
      try {
        const response = await fetch("/api/pipelines/health", { cache: "no-store", signal: controller.signal });
        const payload: { tenants?: string[]; error?: string } = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(payload.tenants)) throw new Error(readError(payload, "Não foi possível consultar a saúde operacional."));
        if (!controller.signal.aborted) { setEnabledTenants(payload.tenants); setListError(null); }
      } catch (cause) {
        if (!controller.signal.aborted) setListError(cause instanceof Error ? cause.message : "Falha ao consultar a saúde operacional.");
      }
    }
    void listTenants();
    return () => controller.abort();
  }, [reload, simulated]);

  useEffect(() => {
    setHealth(null); setError(null);
    if (simulated || !tenantId || !enabledTenants?.includes(tenantId)) { setLoading(false); return; }
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      try {
        const response = await fetch(`/api/pipelines/health?tenantId=${encodeURIComponent(tenantId!)}`, { cache: "no-store", signal: controller.signal });
        const payload: Health & { error?: string } = await response.json().catch(() => ({} as Health));
        if (!response.ok || payload.tenantId !== tenantId || !payload.durationCoverage || !Array.isArray(payload.slowestJobs)) throw new Error(readError(payload, "Não foi possível carregar a saúde deste cliente."));
        if (!controller.signal.aborted) setHealth(payload);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Falha ao carregar a saúde deste cliente.");
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [tenantId, enabledTenants, reload, simulated]);

  const health = loadedHealth?.tenantId === tenantId ? loadedHealth : null;
  if (simulated || !tenantId) return null;
  const supported = enabledTenants?.includes(tenantId);
  const stageCounts = health?.durationCoverage.stageCounts;
  const stages = stageCounts ? [
    ["extração", stageCounts.extraction], ["normalização", stageCounts.normalization], ["mapping", stageCounts.mapping],
    ["validação", stageCounts.validation], ["carga", stageCounts.load],
  ] as const : [];

  return <section aria-labelledby="pipeline-health-title" className="min-w-0 rounded-xl border border-white/10 bg-[#202126] px-4 py-3 md:px-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2"><Activity className="size-4 text-[#ffb03f]" aria-hidden="true" /><h2 id="pipeline-health-title" className="text-sm font-semibold text-[#f5f0e7]">Saúde operacional · {tenantId}</h2><span className="text-[.6875rem] text-[#92918f]">evidências observadas</span></div>
      <button type="button" onClick={() => setReload((value) => value + 1)} disabled={loading} aria-label="Atualizar saúde operacional" className="rounded-lg border border-white/10 p-1.5 text-[#b9b6b1] hover:text-[#ffb03f] disabled:opacity-40"><RefreshCcw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /></button>
    </div>
    {listError || error ? <p role="alert" className="mt-3 text-xs text-[#ffb3aa]">{listError || error}</p>
      : enabledTenants === null || loading ? <div role="status" className="mt-3 grid gap-2 sm:grid-cols-3"><div className="brand-skeleton h-12 rounded" /><div className="brand-skeleton h-12 rounded" /><div className="brand-skeleton h-12 rounded" /></div>
      : !supported ? <p className="mt-2 text-xs text-[#b9b6b1]">Ponte e inventário ainda não estão habilitados juntos para este cliente.</p>
      : !health ? <p className="mt-2 text-xs text-[#b9b6b1]">Saúde ainda não disponível.</p>
      : <div className="mt-3 grid gap-4 border-t border-white/10 pt-3 text-xs lg:grid-cols-[1fr_1.2fr_1fr]">
        <div className="space-y-1 text-[#b9b6b1]"><p className="font-semibold text-[#f5f0e7]">Frescor da ponte e run</p><p>Conexão: <strong className="font-medium text-[#d2cec7]">{freshnessLabel(health.heartbeat.state)}</strong> · {elapsed(health.heartbeat.ageSeconds)}</p><p>Última run: <strong className="font-medium text-[#d2cec7]">{freshnessLabel(health.runFreshness.state)}</strong> · {elapsed(health.runFreshness.ageSeconds)}</p>{health.runFreshness.startedAt && <p title={health.runFreshness.startedAt}>Início observado: {formatDate(health.runFreshness.startedAt)}</p>}<p>ETL: {health.etlStatus === "unknown" ? "desconhecido" : health.etlStatus === "success" ? "sucesso confirmado no ExecutionLogger" : health.etlStatus === "failed" ? "falha confirmada no ExecutionLogger" : "parcial no ExecutionLogger"}</p>{health.status === "ambiguous" && <p className="text-[#ffb03f]">Registro ambíguo; confira os detalhes da execução.</p>}</div>
        <div className="space-y-1 text-[#b9b6b1]"><p className="font-semibold text-[#f5f0e7]">Cobertura dos tempos</p><p>Total medido: <strong className="font-medium text-[#d2cec7]">{health.durationCoverage.jobsWithTotal} / {health.durationCoverage.matchedJobs}</strong> jobs observados · catálogo {health.durationCoverage.catalogJobs}</p><p>Extração medida: {health.durationCoverage.jobsWithExtraction} jobs</p><p className="leading-relaxed">Etapas: {stages.map(([label, count]) => `${label} ${count}`).join(" · ")}</p><p className="text-[#92918f]">Sem tempo registrado significa dado desconhecido, não falha.</p></div>
        <div className="space-y-1 text-[#b9b6b1]"><p className="font-semibold text-[#f5f0e7]">Maiores tempos observados</p>{health.slowestJobs.length ? <ol className="space-y-1">{health.slowestJobs.slice(0, 3).map((job) => <li key={job.id} className="flex min-w-0 justify-between gap-2"><span className="truncate" title={job.name}>{job.name}</span><span className="shrink-0 text-[#d2cec7]">{formatDuration(job.totalSeconds)} · {job.confidence === "measured" ? "medido" : job.confidence === "derived" ? "derivado" : "incerto"}</span></li>)}</ol> : <p>Sem tempos confiáveis para comparar.</p>}</div>
      </div>}
  </section>;
}
