"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Clock3, Database, FlaskConical } from "lucide-react";
import { JobTimeline } from "./JobTimeline";
import { etlLabel, formatDate, formatDuration, gatewayLabel, runSourceLabel, runStatusLabel, statusLabel, type JobTimingView, type OverviewView, type RunView } from "./model";
import { usePipelineTenant } from "./usePipelineTenant";

const stages = [
  { key: "extraction", label: "Extração" },
  { key: "normalization", label: "Normalização" },
  { key: "mapping", label: "Mapping" },
  { key: "validation", label: "Validação" },
  { key: "load", label: "Carga" },
] as const;

export function RunDetail({ runId, initialTenantId }: { runId: string; initialTenantId?: string }) {
  const [, selectTenant] = usePipelineTenant();
  const [run, setRun] = useState<RunView | null>(null);
  const [tenantName, setTenantName] = useState("");
  const [selected, setSelected] = useState<JobTimingView | null>(null);
  const [simulated, setSimulated] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tenantId, setTenantId] = useState(initialTenantId ?? "");
  const [reloadToken, setReloadToken] = useState(0);
  const displayedRunStatus = run ? runStatusLabel(run, simulated) : null;
  const failedJobs = run?.jobs.filter((job) => job.status === "failed") ?? [];
  const timedJobs = run?.jobs.filter((job) => job.endedAt && job.totalSeconds != null && Number.isFinite(job.totalSeconds) && job.totalSeconds >= 0) ?? [];
  const longestJob = timedJobs.reduce<JobTimingView | null>((longest, job) => !longest || (job.totalSeconds ?? 0) > (longest.totalSeconds ?? 0) ? job : longest, null);
  const observedStages = selected ? stages.flatMap(({ key, label }) => {
    const timing = selected.stages?.find((stage) => stage.stage === key);
    const fallbackExtraction = key === "extraction" && !timing ? selected.extractSeconds : null;
    const duration = timing?.durationSeconds ?? fallbackExtraction;
    return duration == null ? [] : [{ key, label, timing, duration, fallbackExtraction }];
  }) : [];

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(null);
      setRun(null);
      setSelected(null);
      setTenantName("");
      try {
        const response = await fetch("/api/pipelines/overview", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(`Não foi possível carregar a execução (HTTP ${response.status}).`);
        const data: OverviewView = await response.json();
        const tenant = data.tenants.find((item) => item.id === initialTenantId)
          ?? data.tenants.find((item) => item.lastRun?.id === runId);
        if (!tenant) throw new Error("Cliente da execução não encontrado. Abra a execução pela lista de histórico.");
        const demo = data.simulated || tenant.agentStatus === "simulated";
        setSimulated(demo);
        setTenantName(tenant.name);
        setTenantId(tenant.id);
        let selectedRun: RunView;
        if (demo) {
          if (!tenant.lastRun || tenant.lastRun.id !== runId) throw new Error("Execução de exemplo não encontrada.");
          selectedRun = tenant.lastRun;
        } else {
          const detail = await fetch(`/api/pipelines/runs/${encodeURIComponent(runId)}?tenantId=${encodeURIComponent(tenant.id)}`, { cache: "no-store", signal: controller.signal });
          const payload: { run?: RunView; error?: string } = await detail.json();
          if (!detail.ok) throw new Error(payload.error ?? `Não foi possível carregar a execução (HTTP ${detail.status}).`);
          if (!payload.run || payload.run.id !== runId || payload.run.tenantId !== tenant.id) throw new Error("Resposta inválida da execução.");
          selectedRun = payload.run;
        }
        if (controller.signal.aborted) return;
        setRun(selectedRun);
        setSelected(selectedRun.jobs[0] ?? null);
        selectTenant(tenant.id);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Falha ao carregar execução.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [runId, initialTenantId, reloadToken, selectTenant]);

  return (
    <main className="brand-page min-h-[calc(100vh-4rem)] px-4 pb-8 pt-4 md:px-7 md:pt-5">
      <div className="space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#222327] px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link href={`/pipelines/runs${tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : ""}`} aria-label="Voltar às execuções" className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-white/10 text-[#b9b6b1] transition hover:border-[#ffb03f]/50 hover:text-[#ffb03f]"><ArrowLeft className="size-4" /></Link>
            <div className="min-w-0">
              <p className="text-[.6875rem] font-semibold uppercase tracking-[.14em] text-[#ffb03f]">Execução · {loading ? "carregando" : error ? "indisponível" : simulated ? "dados de exemplo" : "dados observados"}</p>
              <h1 className="truncate text-lg font-semibold text-[#f5f0e7] md:text-xl" title={runId}>{runId}</h1>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-md border border-white/10 bg-[#1c1d21] px-2.5 py-1.5 text-[#f5f0e7]">{tenantName || "Cliente"}</span>
            {run && <span className="rounded-md border border-white/10 bg-[#1c1d21] px-2.5 py-1.5 text-[#b9b6b1]">{runSourceLabel(run.source)}</span>}
            <span className="rounded-md border border-[#ffb03f]/30 bg-[#ffb03f]/10 px-2.5 py-1.5 font-medium text-[#ffb03f]">{displayedRunStatus ?? (loading ? "Carregando" : "Indisponível")}</span>
          </div>
        </header>
        {loading ? <div className="brand-admin-panel p-6" role="status"><div className="brand-skeleton h-6 w-40 rounded" /><div className="brand-skeleton mt-5 h-48 w-full rounded" /></div>
          : error ? <div role="alert" className="brand-admin-panel p-6 text-sm text-[#ff9186]">{error}<button type="button" onClick={() => setReloadToken((value) => value + 1)} className="ml-3 rounded border border-white/20 px-2 py-1 text-[#f5f0e7]">Tentar novamente</button></div>
          : run ? (
            <>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
                <DetailMetric icon={FlaskConical} label="Estado" value={displayedRunStatus ?? "Não confirmado"} />
                <DetailMetric icon={Clock3} label="Início" value={formatDate(run.startedAt)} />
                <DetailMetric icon={Database} label="Fim" value={formatDate(run.endedAt)} />
                <DetailMetric icon={Database} label="ETL" value={etlLabel(run, simulated)} />
                <DetailMetric icon={Database} label="Gateway Power BI" value={gatewayLabel(run, simulated)} />
              </div>
              {!simulated && <p className="text-xs text-[#b9b6b1]">{run.verification ? `Verificação somente de leitura no ExecutionLogger · ID ${run.verification.executionId} · ${formatDate(run.verification.verifiedAt)}.` : "Somente observação de log; conclusão do ETL e do gateway não confirmadas."}</p>}
              {run.verification?.inconsistent && <p role="status" className="rounded-lg border border-[#ffb03f]/30 bg-[#ffb03f]/[.06] p-3 text-xs text-[#f5d69e]">Evidências divergentes entre log e banco. Revise esta execução antes de agir.</p>}
              <section className="brand-admin-panel p-4" aria-label="Linha do tempo da execução">
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-base font-semibold">Linha do tempo</h2><p className="text-xs text-[#b9b6b1]">{run.jobs.length} jobs · início {formatDate(run.startedAt)}</p></div>
                <div className="max-h-[min(58vh,42rem)] overflow-y-auto pr-1"><JobTimeline jobs={run.jobs} /></div>
              </section>
              <div className="grid gap-4 xl:grid-cols-[minmax(15rem,1fr)_minmax(0,2fr)]">
                <section className="brand-admin-panel p-4" aria-label="Jobs da execução">
                  <h2 className="text-lg font-semibold">Jobs</h2>
                  {(failedJobs.length > 0 || longestJob) && <div className="mt-3 flex flex-wrap gap-2" aria-label="Atalhos de análise dos jobs">
                    {failedJobs.length > 0 && <button type="button" onClick={() => setSelected(failedJobs[0])} className="rounded-lg border border-[#ff9186]/35 bg-[#ff9186]/[.07] px-2.5 py-1.5 text-xs text-[#ffd0ca] transition hover:border-[#ff9186]/70">Ver primeira falha ({failedJobs.length})</button>}
                    {longestJob && <button type="button" onClick={() => setSelected(longestJob)} className="rounded-lg border border-[#ffb03f]/30 bg-[#ffb03f]/[.06] px-2.5 py-1.5 text-xs text-[#ffcb7f] transition hover:border-[#ffb03f]/65">Maior duração registrada · {formatDuration(longestJob.totalSeconds)}</button>}
                  </div>}
                  <div className="mt-3 max-h-[min(70vh,42rem)] space-y-2 overflow-y-auto pr-1">
                    {run.jobs.map((job, index) => <button key={job.id ?? `${job.name}-${index}`} onClick={() => setSelected(job)} aria-pressed={selected === job} className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition ${selected === job ? "border-[#ffb03f] bg-[#ffb03f]/10" : "border-white/10 bg-[#1c1d21] hover:border-white/25"}`}><span className="block font-medium">{job.name}</span><span className="mt-0.5 block text-xs text-[#b9b6b1]">{statusLabel(job.status)} · {formatDuration(job.totalSeconds)}</span></button>)}
                  </div>
                </section>
                <section className="brand-admin-panel p-4" aria-label="Detalhes do job selecionado">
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
                      {observedStages.length === 0 ? <p className="mt-3 rounded-xl border border-dashed border-white/15 p-4 text-sm text-[#b9b6b1]">Ainda não há duração por etapa registrada para este job.</p> : <ol className="mt-3 space-y-2">
                        {observedStages.map(({ key, label, timing, duration, fallbackExtraction }) => {
                          const basis = simulated
                            ? "Exemplo"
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
                      </ol>}
                    </div>
                    <p className="mt-5 rounded-xl border border-white/10 bg-[#1c1d21] p-3 text-xs leading-relaxed text-[#b9b6b1]">{simulated ? "Tempos de exemplo para explorar a interface." : "O tempo total e a extração vêm dos registros do _PY. Outros intervalos podem ser calculados entre horários do log; confira sempre a origem indicada."}</p>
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
  return <div className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#222327] px-4 py-3"><div className="min-w-0"><p className="text-xs text-[#b9b6b1]">{label}</p><p className="mt-1 truncate text-sm font-semibold" title={value}>{value}</p></div><Icon className="size-4 shrink-0 text-[#ffb03f]" aria-hidden="true" /></div>;
}

function Item({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-[#1c1d21] p-3"><dt className="text-xs text-[#b9b6b1]">{label}</dt><dd className="mt-1 text-sm font-medium">{value}</dd></div>;
}
