"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity, ArrowRight, CalendarClock, Clock3, FlaskConical, Workflow } from "lucide-react";
import { JobTimeline } from "./JobTimeline";
import { formatDate, formatDuration, statusLabel, type OverviewView } from "./model";

export function PipelinesOverview() {
  const [data, setData] = useState<OverviewView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/pipelines/overview", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(`Não foi possível carregar a visão geral (HTTP ${response.status}).`);
        const result: OverviewView = await response.json();
        if (!Array.isArray(result.tenants) || !["demo", "live", "unavailable"].includes(result.mode)) throw new Error("Resposta inválida da visão geral.");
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
  }, []);

  const tenant = data?.tenants.find((item) => item.id === selectedTenantId) ?? data?.tenants[0];
  const run = tenant?.lastRun;
  const jobs = run?.jobs ?? [];
  const stats = {
    count: jobs.length,
    failed: jobs.filter((job) => job.status === "failed").length,
    totalSeconds: jobs.reduce((sum, job) => sum + (job.totalSeconds ?? 0), 0),
    slowest: jobs.filter((job) => job.totalSeconds != null).sort((a, b) => (b.totalSeconds ?? 0) - (a.totalSeconds ?? 0))[0],
  };

  return (
    <main className="brand-page min-h-screen px-4 pb-12 pt-20 md:px-7 md:pt-24">
      <div className="space-y-6">
        <header className="brand-admin-hero">
          <div className="relative z-10 max-w-3xl">
            <p className="brand-admin-eyebrow">OPERAÇÃO DE DADOS · {data?.mode === "live" ? "AO VIVO" : data?.mode === "unavailable" ? "INDISPONÍVEL" : "SIMULAÇÃO"}</p>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-[#f5f0e7] md:text-4xl">Pipelines</h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#b9b6b1]">Acompanhe as cargas, encontre gargalos e investigue cada execução. {data?.mode === "live" ? "Os resultados abaixo vêm da ponte local." : data?.mode === "unavailable" ? "A ponte local não forneceu dados atuais." : "Esta primeira área usa somente dados simulados; nenhuma carga real é acionada aqui."}</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link href="/pipelines/demo" className="inline-flex items-center gap-2 rounded-xl bg-[#ffb03f] px-4 py-2 text-sm font-semibold text-[#242326] transition hover:bg-[#ffc16a]"><FlaskConical className="size-4" />Abrir laboratório<ArrowRight className="size-4" /></Link>
            </div>
          </div>
          <span className="brand-admin-hero-mark" aria-hidden="true" />
        </header>

        {!loading && !error && data && data.tenants.length > 1 && (
          <section className="brand-admin-panel p-4" aria-label="Selecionar cliente">
            <p className="brand-admin-section-kicker mb-3">CLIENTES</p>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {data.tenants.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={item.id === tenant?.id}
                  onClick={() => setSelectedTenantId(item.id)}
                  className={`inline-flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm transition ${item.id === tenant?.id ? "border-[#ffb03f] bg-[#ffb03f]/10 text-[#f5f0e7]" : "border-white/15 text-[#b9b6b1] hover:border-[#ffb03f]/50 hover:text-[#f5f0e7]"}`}
                >
                  <span className={`size-2 rounded-full ${item.agentStatus === "online" ? "bg-[#6cc997]" : item.agentStatus === "offline" ? "bg-[#ff9186]" : "bg-[#ffb03f]"}`} aria-hidden="true" />
                  {item.name}
                </button>
              ))}
            </div>
          </section>
        )}
        {!loading && !error && tenant?.agentStatus === "offline" && (
          <div role="status" className="brand-admin-panel border border-[#ffb03f]/30 p-5"><p className="font-semibold text-[#ffb03f]">Ponte local indisponível para {tenant.name}</p><p className="mt-2 text-sm text-[#b9b6b1]">Os dados abaixo são o último snapshot recebido e podem estar desatualizados. Nenhuma carga pode ser iniciada por esta tela.</p></div>
        )}
        {loading ? (
          <div className="space-y-4" role="status" aria-label="Carregando Pipelines">
            <div className="grid gap-3 md:grid-cols-4">{Array.from({ length: 4 }, (_, index) => <div key={index} className="brand-admin-stat"><div className="brand-skeleton h-4 w-24 rounded" /><div className="brand-skeleton mt-5 h-8 w-16 rounded" /></div>)}</div>
            <div className="brand-admin-panel p-5"><div className="brand-skeleton h-6 w-56 rounded" /><div className="brand-skeleton mt-5 h-48 w-full rounded" /></div>
          </div>
        ) : error ? (
          <div role="alert" className="brand-admin-panel p-6"><p className="font-semibold text-[#ff9186]">Falha ao carregar Pipelines</p><p className="mt-2 text-sm text-[#b9b6b1]">{error}</p><button onClick={() => window.location.reload()} className="mt-4 rounded-lg border border-white/20 px-3 py-2 text-sm hover:border-[#ffb03f]">Tentar novamente</button></div>
        ) : !tenant || !run ? (
          <div className="brand-admin-panel p-6"><p className="font-semibold">Nenhuma execução disponível</p><p className="mt-2 text-sm text-[#b9b6b1]">{data?.simulated ? "O laboratório ainda não tem uma execução para mostrar." : "A ponte ainda não enviou uma execução observada para este cliente."}</p></div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Metric icon={Activity} label="Estado da última carga" value={statusLabel(run.status)} detail={formatDate(run.endedAt)} />
              <Metric icon={Workflow} label="Jobs observados" value={String(stats.count)} detail={stats.failed ? `${stats.failed} com falha` : data?.simulated ? "Sem falhas nesta simulação" : "Nenhuma falha observada no snapshot"} />
              <Metric icon={Clock3} label="Soma dos tempos dos jobs" value={formatDuration(stats.totalSeconds)} detail="Não equivale à duração da run se houver paralelismo" />
              <Metric icon={CalendarClock} label="Próximo agendamento" value={tenant.nextScheduledAt ? formatDate(tenant.nextScheduledAt) : "Não configurado"} detail={tenant.agentStatus === "simulated" ? "Ponte local: simulação" : `Ponte local: ${statusLabel(tenant.agentStatus)}`} />
            </div>

            <section className="brand-admin-panel p-4 md:p-6" aria-labelledby="pipelines-runs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="brand-admin-section-kicker">{data?.simulated ? "CLIENTE DE DEMONSTRAÇÃO" : "CLIENTE"}</p>
                  <h2 id="pipelines-runs" className="mt-1 text-xl font-semibold text-[#f5f0e7]">{tenant.name}</h2>
                  <p className="mt-1 text-xs text-[#b9b6b1]">Execução {run.id} · início {formatDate(run.startedAt)} · {data?.simulated ? "dados simulados" : "dados observados"}</p>
                </div>
                <Link href={`/pipelines/runs/${encodeURIComponent(run.id)}`} className="inline-flex items-center gap-2 rounded-lg border border-[#ffb03f]/40 px-3 py-2 text-sm text-[#ffb03f] transition hover:bg-[#ffb03f]/10">Ver execução<ArrowRight className="size-4" /></Link>
              </div>
              {stats.slowest && <p className="mt-5 rounded-lg border border-[#ffb03f]/20 bg-[#ffb03f]/[.05] p-3 text-sm text-[#f5f0e7]">Maior duração: <strong>{stats.slowest.name}</strong> · {formatDuration(stats.slowest.totalSeconds)}.</p>}
            </section>

            <section className="brand-admin-panel p-4 md:p-6" aria-labelledby="pipelines-gantt">
              <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                <div><p className="brand-admin-section-kicker">LINHA DO TEMPO</p><h2 id="pipelines-gantt" className="mt-1 text-xl font-semibold text-[#f5f0e7]">Tempo por job</h2></div>
                <p className="text-xs text-[#b9b6b1]">Cada barra mostra início e fim no mesmo intervalo · {data?.simulated ? "simulação" : "dados observados"}</p>
              </div>
              <JobTimeline jobs={jobs} />
            </section>
          </>
        )}
      </div>
    </main>
  );
}

function Metric({ icon: Icon, label, value, detail }: { icon: typeof Activity; label: string; value: string; detail: string }) {
  return <div className="brand-admin-stat"><div className="flex items-start justify-between gap-3"><p className="text-xs text-[#b9b6b1]">{label}</p><Icon className="size-5 shrink-0 text-[#ffb03f]" aria-hidden="true" /></div><p className="mt-5 truncate text-xl font-semibold text-[#f5f0e7]" title={value}>{value}</p><p className="mt-1 truncate text-xs text-[#b9b6b1]" title={detail}>{detail}</p></div>;
}
