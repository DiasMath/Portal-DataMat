"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Clock3, RefreshCcw, Workflow } from "lucide-react";
import { JobTimeline } from "./JobTimeline";
import { usePipelineTenant } from "./usePipelineTenant";
import { PipelinesHealth } from "./PipelinesHealth";
import { ambiguousRunNotice, etlLabel, formatDate, formatDuration, gatewayLabel, runSourceLabel, runStatusLabel, statusLabel, type OverviewView } from "./model";

function stateTone(status: string) {
  if (status === "success" || status === "online") return "bg-[#7dcc9b]";
  if (status === "failed" || status === "offline") return "bg-[#ff9186]";
  if (status === "running") return "bg-[#87bedb]";
  return "bg-[#ffb03f]";
}

export function PipelinesOverview() {
  const [data, setData] = useState<OverviewView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedTenantId, setSelectedTenantId] = usePipelineTenant();
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch("/api/pipelines/overview", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Não foi possível carregar a visão geral (HTTP " + response.status + ").");
        const result: OverviewView = await response.json();
        if (!Array.isArray(result.tenants) || !["demo", "live", "unavailable"].includes(result.mode)) {
          throw new Error("Resposta inválida da visão geral.");
        }
        setData(result);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "Falha ao carregar os dados.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [reloadToken]);

  const tenant = data?.tenants.find((item) => item.id === selectedTenantId) ?? data?.tenants[0];
  const isDemo = tenant?.agentStatus === "simulated";
  const run = tenant?.lastRun;
  const ambiguousNotice = ambiguousRunNotice(tenant?.ambiguousRunCount);
  const jobs = run?.jobs ?? [];
  const measuredJobs = jobs.filter((job) => job.totalSeconds != null);
  const stats = {
    count: jobs.length,
    failed: jobs.filter((job) => job.status === "failed").length,
    totalSeconds: measuredJobs.length
      ? measuredJobs.reduce((sum, job) => sum + (job.totalSeconds ?? 0), 0)
      : null,
    slowest: measuredJobs.sort((a, b) => (b.totalSeconds ?? 0) - (a.totalSeconds ?? 0))[0],
  };
  const modeLabel = !data
    ? "Carregando"
    : isDemo
    ? "Dados de exemplo"
    : tenant?.monitoringEnabled === false
    ? "Ponte não habilitada"
    : tenant?.agentStatus === "online"
    ? "Ponte ativa"
    : "Ponte sem atualização";

  useEffect(() => {
    if (!data || loading || isDemo || tenant?.monitoringEnabled === false) return;
    const refresh = () => { if (document.visibilityState === "visible") setReloadToken((value) => value + 1); };
    const timer = window.setInterval(refresh, 30_000);
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [data, loading, isDemo, tenant?.monitoringEnabled]);

  return (
    <main className="brand-page min-h-[calc(100vh-4rem)] px-4 pb-10 pt-4 md:px-6 md:pt-5">
      <div className="space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div className="min-w-0">
            <p className="brand-admin-section-kicker">OPERAÇÃO / PIPELINES</p>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight text-[#f5f0e7]">Pipelines</h1>
              <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[.04] px-2.5 py-1 text-xs text-[#d2cec7]">
                <span className={"size-2 rounded-full " + (isDemo ? "bg-[#ffb03f]" : tenant?.agentStatus === "online" ? "bg-[#7dcc9b]" : "bg-[#ff9186]")} aria-hidden="true" />
                {modeLabel}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setReloadToken((value) => value + 1)}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-sm text-[#d2cec7] transition hover:border-[#ffb03f]/50 hover:text-[#f5f0e7] disabled:opacity-50"
            >
              <RefreshCcw className={"size-4 " + (loading ? "animate-spin" : "")} aria-hidden="true" />
              Atualizar
            </button>
            <Link href="/pipelines/flows" className="inline-flex items-center gap-2 rounded-lg bg-[#ffb03f] px-3 py-2 text-sm font-semibold text-[#242326] transition hover:bg-[#ffc16a]">
              <Workflow className="size-4" aria-hidden="true" />
              Abrir flow
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </div>
        </header>

        {!error && data && data.tenants.length > 1 && (
          <section className="flex min-w-0 flex-wrap items-center gap-2" aria-label="Selecionar cliente">
            <span className="mr-1 text-xs font-semibold uppercase tracking-[.14em] text-[#b9b6b1]">Cliente</span>
            {data.tenants.map((item) => {
              const selected = item.id === tenant?.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setSelectedTenantId(item.id)}
                  className={"inline-flex max-w-[14rem] items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition " + (selected ? "border-[#ffb03f]/50 bg-[#ffb03f]/10 text-[#f5f0e7]" : "border-white/10 text-[#b9b6b1] hover:border-[#ffb03f]/50 hover:text-[#f5f0e7]")}
                >
                  <span className={"size-2 shrink-0 rounded-full " + stateTone(item.agentStatus)} aria-hidden="true" />
                  <span className="truncate" title={item.name}>{item.name}</span>
                </button>
              );
            })}
          </section>
        )}

        {!error && ambiguousNotice && <p role="status" className="rounded-lg border border-[#ffb03f]/20 bg-[#ffb03f]/[.04] px-3 py-2 text-xs text-[#d9c4a2]">{ambiguousNotice}</p>}

        {!error && data && <PipelinesHealth tenantId={tenant?.id ?? null} simulated={isDemo} />}

        <div className="min-w-0 space-y-4">
            {!error && tenant?.agentStatus === "offline" && (
              <div role="status" className="flex items-start gap-3 rounded-xl border border-[#ffb03f]/30 bg-[#ffb03f]/[.06] px-4 py-3 text-sm">
                <span className="mt-1 size-2 shrink-0 rounded-full bg-[#ff9186]" aria-hidden="true" />
                <p><strong className="text-[#f5f0e7]">Ponte offline para {tenant.name}.</strong> <span className="text-[#b9b6b1]">A execução mostrada pode estar desatualizada.</span></p>
              </div>
            )}

            {loading && !data ? (
              <div className="space-y-4" role="status" aria-label="Carregando Pipelines">
                <div className="brand-admin-panel p-5"><div className="brand-skeleton h-5 w-48 rounded" /><div className="brand-skeleton mt-5 h-20 rounded" /></div>
                <div className="brand-admin-panel p-5"><div className="brand-skeleton h-5 w-40 rounded" /><div className="brand-skeleton mt-5 h-48 rounded" /></div>
              </div>
            ) : error ? (
              <div role="alert" className="brand-admin-panel p-5">
                <p className="font-semibold text-[#ff9186]">Falha ao carregar Pipelines</p>
                <p className="mt-2 text-sm text-[#b9b6b1]">{error}</p>
                <button onClick={() => setReloadToken((value) => value + 1)} className="mt-4 rounded-lg border border-white/20 px-3 py-2 text-sm hover:border-[#ffb03f]">Tentar novamente</button>
              </div>
            ) : !tenant || !run ? (
              <div className="brand-admin-panel p-6">
                <h2 className="text-lg font-semibold text-[#f5f0e7]">Nenhuma execução disponível</h2>
                <p className="mt-2 text-sm text-[#b9b6b1]">{isDemo ? "Não há execução de exemplo para mostrar." : ambiguousNotice ? "Nenhuma execução com início confiável foi adicionada ao histórico deste cliente." : "A ponte ainda não enviou uma execução observada para este cliente."}</p>
              </div>
            ) : (
              <>
                <section className="brand-admin-panel overflow-hidden" aria-labelledby="pipeline-last-run">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-5">
                    <div className="min-w-0">
                      <p className="brand-admin-section-kicker">ÚLTIMA EXECUÇÃO / {tenant.name}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <h2 id="pipeline-last-run" className="truncate text-base font-semibold text-[#f5f0e7]" title={run.id}>{run.id}</h2>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-2 py-0.5 text-xs text-[#d2cec7]">
                          <span className={"size-1.5 rounded-full " + stateTone(run.verification?.etl.status === "success" ? "success" : run.verification?.etl.status === "failed" || run.status === "failed" ? "failed" : "unknown")} aria-hidden="true" />
                          {runStatusLabel(run, isDemo)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#b9b6b1]">Início {formatDate(run.startedAt)} · {runSourceLabel(run.source)}{isDemo ? " · dados de exemplo" : ""}</p>
                      <p className="mt-1 text-xs text-[#b9b6b1]">ETL: {etlLabel(run, isDemo)} · Gateway: {gatewayLabel(run, isDemo)}</p>
                      {run.verification?.inconsistent && <p className="mt-1 text-xs text-[#ffb03f]">Evidências divergentes entre log e banco; revisar execução.</p>}
                    </div>
                    <Link href={`/pipelines/runs/${encodeURIComponent(run.id)}?tenantId=${encodeURIComponent(tenant.id)}`} className="inline-flex items-center gap-2 rounded-lg border border-[#ffb03f]/40 px-3 py-2 text-sm text-[#ffb03f] transition hover:bg-[#ffb03f]/10">Abrir execução<ArrowRight className="size-4" aria-hidden="true" /></Link>
                  </div>
                  <div className="grid border-t border-white/10 sm:grid-cols-2 xl:grid-cols-4">
                    <Metric label="Jobs observados" value={String(stats.count)} detail={stats.failed ? String(stats.failed) + " com falha" : "Nenhuma falha observada"} />
                    <Metric label="Tempos dos jobs" value={formatDuration(stats.totalSeconds)} detail={`${measuredJobs.length}/${jobs.length} com tempo · soma sem paralelismo`} />
                    <Metric label="Maior duração" value={stats.slowest ? formatDuration(stats.slowest.totalSeconds) : "Não disponível"} detail={stats.slowest?.name ?? "Sem tempo registrado"} />
                    <Metric label="Próxima carga" value={tenant.nextScheduledAt ? formatDate(tenant.nextScheduledAt) : "Não configurada"} detail={tenant.agentStatus === "simulated" ? "Sem ponte conectada" : "Ponte " + statusLabel(tenant.agentStatus).toLowerCase()} />
                  </div>
                </section>

                <section className="brand-admin-panel min-w-0 p-4 md:p-5" aria-labelledby="pipelines-gantt">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="brand-admin-section-kicker">JOBS DA EXECUÇÃO</p>
                      <h2 id="pipelines-gantt" className="mt-1 text-lg font-semibold text-[#f5f0e7]">Linha do tempo</h2>
                    </div>
                    <p className="flex items-center gap-1.5 text-xs text-[#b9b6b1]"><Clock3 className="size-3.5" aria-hidden="true" />Início e fim no mesmo intervalo</p>
                  </div>
                  <JobTimeline jobs={jobs} />
                </section>
              </>
            )}
        </div>
      </div>
    </main>
  );
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="min-w-0 px-4 py-3 xl:border-r xl:border-white/10 last:xl:border-r-0">
      <p className="text-xs text-[#b9b6b1]">{label}</p>
      <p className="mt-1 truncate text-lg font-semibold text-[#f5f0e7]" title={value}>{value}</p>
      <p className="truncate text-xs text-[#8d8a86]" title={detail}>{detail}</p>
    </div>
  );
}
