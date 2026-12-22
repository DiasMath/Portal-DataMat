"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Clock3, Database, FlaskConical } from "lucide-react";
import { JobTimeline } from "./JobTimeline";
import { formatDate, formatDuration, statusLabel, type JobTimingView, type OverviewView, type RunView } from "./model";

const stages = [
  { key: "extraction", label: "Extração" },
  { key: "normalization", label: "Normalização" },
  { key: "mapping", label: "Mapping" },
  { key: "validation", label: "Validação" },
  { key: "load", label: "Carga" },
] as const;

export function RunDetail({ runId }: { runId: string }) {
  const [run, setRun] = useState<RunView | null>(null);
  const [tenantName, setTenantName] = useState("");
  const [selected, setSelected] = useState<JobTimingView | null>(null);
  const [simulated, setSimulated] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/pipelines/overview", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(`Não foi possível carregar a execução (HTTP ${response.status}).`);
        const data: OverviewView = await response.json();
        const tenant = data.tenants.find((item) => item.lastRun?.id === runId);
        if (!tenant?.lastRun) throw new Error("Execução não encontrada.");
        setSimulated(data.simulated);
        setTenantName(tenant.name);
        setRun(tenant.lastRun);
        setSelected(tenant.lastRun.jobs[0] ?? null);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Falha ao carregar execução.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [runId]);

  return (
    <main className="brand-page min-h-screen px-4 pb-12 pt-20 md:px-7 md:pt-24">
      <div className="space-y-5">
        <Link href="/pipelines" className="inline-flex items-center gap-2 text-sm text-[#b9b6b1] hover:text-[#ffb03f]"><ArrowLeft className="size-4" />Voltar a Pipelines</Link>
        <header className="brand-admin-hero">
          <div className="relative z-10">
            <p className="brand-admin-eyebrow">DETALHE DA EXECUÇÃO · {simulated ? "SIMULAÇÃO" : "DADOS OBSERVADOS"}</p>
            <h1 className="mt-3 text-2xl font-semibold text-[#f5f0e7] md:text-3xl">{runId}</h1>
            <p className="mt-3 text-sm text-[#b9b6b1]">{tenantName || "Cliente"} · {simulated ? "Esta tela não mostra cargas reais." : "Tempos observados pela ponte local."}</p>
          </div>
          <span className="brand-admin-hero-mark" aria-hidden="true" />
        </header>
        {loading ? <div className="brand-admin-panel p-6" role="status"><div className="brand-skeleton h-6 w-40 rounded" /><div className="brand-skeleton mt-5 h-48 w-full rounded" /></div>
          : error ? <div role="alert" className="brand-admin-panel p-6 text-sm text-[#ff9186]">{error}</div>
          : run ? (
            <>
              <div className="grid gap-3 md:grid-cols-3">
                <DetailMetric icon={FlaskConical} label="Estado" value={statusLabel(run.status)} />
                <DetailMetric icon={Clock3} label="Início" value={formatDate(run.startedAt)} />
                <DetailMetric icon={Database} label="Fim" value={formatDate(run.endedAt)} />
              </div>
              <section className="brand-admin-panel p-4 md:p-6">
                <div className="mb-5"><p className="brand-admin-section-kicker">GANTT DOS JOBS</p><h2 className="mt-1 text-xl font-semibold">Duração e sequência</h2></div>
                <JobTimeline jobs={run.jobs} />
              </section>
              <div className="grid gap-4 xl:grid-cols-[minmax(15rem,1fr)_minmax(0,2fr)]">
                <section className="brand-admin-panel p-4 md:p-6" aria-label="Jobs da execução">
                  <h2 className="text-lg font-semibold">Jobs</h2>
                  <div className="mt-4 space-y-2">
                    {run.jobs.map((job, index) => <button key={job.id ?? `${job.name}-${index}`} onClick={() => setSelected(job)} className={`w-full rounded-xl border p-3 text-left text-sm transition ${selected === job ? "border-[#ffb03f] bg-[#ffb03f]/10" : "border-white/10 bg-[#1c1d21] hover:border-white/25"}`}><span className="block font-medium">{job.name}</span><span className="mt-1 block text-xs text-[#b9b6b1]">{statusLabel(job.status)} · {formatDuration(job.totalSeconds)}</span></button>)}
                  </div>
                </section>
                <section className="brand-admin-panel p-4 md:p-6" aria-label="Detalhes do job selecionado">
                  {selected ? <>
                    <p className="brand-admin-section-kicker">JOB SELECIONADO</p>
                    <h2 className="mt-1 text-xl font-semibold">{selected.name}</h2>
                    <dl className="mt-5 grid gap-3 sm:grid-cols-2">
                      <Item label="Estado" value={statusLabel(selected.status)} />
                      <Item label="Duração total" value={formatDuration(selected.totalSeconds)} />
                      <Item label="Início" value={formatDate(selected.startedAt)} />
                      <Item label="Fim" value={formatDate(selected.endedAt)} />
                      <Item label="Extração" value={formatDuration(selected.extractSeconds)} />
                      <Item label="Origem do tempo" value={selected.confidence === "measured" ? "Medido" : selected.confidence === "derived" ? "Calculado" : "Não confirmado"} />
                    </dl>
                    <div className="mt-6">
                      <h3 className="text-base font-semibold">Etapas do job</h3>
                      <p className="mt-1 text-xs text-[#b9b6b1]">Duração por etapa quando os registros oferecem evidência suficiente.</p>
                      <ol className="mt-3 space-y-2">
                        {stages.map(({ key, label }) => {
                          const timing = selected.stages?.find((stage) => stage.stage === key);
                          const fallbackExtraction = key === "extraction" && !timing ? selected.extractSeconds : null;
                          const duration = timing?.durationSeconds ?? fallbackExtraction;
                          const basis = simulated && duration != null
                            ? "Simulado"
                            : timing?.basis === "measured" || fallbackExtraction != null
                              ? "Medido"
                              : timing?.basis === "log_timestamps"
                                ? "Calculado entre logs"
                                : null;
                          return (
                            <li key={key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#1c1d21] px-3 py-2.5">
                              <div>
                                <p className="text-sm font-medium text-[#f5f0e7]">{label}</p>
                                {timing && <p className="text-xs text-[#b9b6b1]">{formatDate(timing.startedAt)} → {formatDate(timing.endedAt)}</p>}
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-semibold text-[#f5f0e7]">{formatDuration(duration)}</span>
                                {basis && <span className={`rounded-full border px-2 py-0.5 text-[.6875rem] font-medium ${basis === "Calculado entre logs" ? "border-[#87bedb]/40 text-[#87bedb]" : "border-[#8cd7ae]/40 text-[#8cd7ae]"}`}>{basis}</span>}
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                    <p className="mt-5 rounded-xl border border-white/10 bg-[#1c1d21] p-3 text-xs leading-relaxed text-[#b9b6b1]">{simulated ? "Os tempos desta tela são simulados. Na versão conectada, o tempo total e a extração virão dos registros do _PY." : "O tempo total e a extração vêm dos registros do _PY. Outros intervalos podem ser calculados entre horários do log; confira sempre a origem indicada."}</p>
                  </> : <p className="text-sm text-[#b9b6b1]">Selecione um job para ver os detalhes.</p>}
                </section>
              </div>
            </>
          ) : null}
      </div>
    </main>
  );
}

function DetailMetric({ icon: Icon, label, value }: { icon: typeof Clock3; label: string; value: string }) {
  return <div className="brand-admin-stat"><div className="flex items-center justify-between"><p className="text-xs text-[#b9b6b1]">{label}</p><Icon className="size-5 text-[#ffb03f]" aria-hidden="true" /></div><p className="mt-4 text-lg font-semibold">{value}</p></div>;
}

function Item({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-[#1c1d21] p-3"><dt className="text-xs text-[#b9b6b1]">{label}</dt><dd className="mt-1 text-sm font-medium">{value}</dd></div>;
}
