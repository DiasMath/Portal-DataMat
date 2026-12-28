"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight, RefreshCcw, Search } from "lucide-react";
import { ambiguousRunNotice, etlLabel, formatDate, gatewayLabel, runSourceLabel, runStatusLabel, type OverviewView, type RunView } from "./model";
import { usePipelineTenant } from "./usePipelineTenant";

type RunSummary = {
  id: string; tenantId: string; status: RunView["status"]; startedAt: string; endedAt: string | null;
  jobCount: number; evidence?: "log_observed" | "ambiguous"; source: string; verification?: RunView["verification"];
};
type HistoryPage = { tenantId: string; runs: RunSummary[]; nextCursor: string | null };

function runStatus(run: RunSummary, isDemo: boolean): string {
  return runStatusLabel(run, isDemo);
}

export function RunsList({ initialTenantId }: { initialTenantId?: string }) {
  const [overview, setOverview] = useState<OverviewView | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [selectedTenantId, setSelectedTenantId] = usePipelineTenant();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [query, setQuery] = useState("");
  const [backgroundIssue, setBackgroundIssue] = useState<string | null>(null);

  useEffect(() => { if (initialTenantId) setSelectedTenantId(initialTenantId); }, [initialTenantId, setSelectedTenantId]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadOverview() {
      setOverviewLoading(true);
      setOverviewError(null);
      try {
        const response = await fetch("/api/pipelines/overview", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(`Não foi possível carregar os clientes (HTTP ${response.status}).`);
        const result: OverviewView = await response.json();
        if (!Array.isArray(result.tenants)) throw new Error("Resposta inválida dos clientes.");
        setOverview(result);
      } catch (cause) {
        if (!controller.signal.aborted) setOverviewError(cause instanceof Error ? cause.message : "Falha ao carregar clientes.");
      } finally {
        if (!controller.signal.aborted) setOverviewLoading(false);
      }
    }
    void loadOverview();
    return () => controller.abort();
  }, [reloadToken]);

  const tenant = overview?.tenants.find((item) => item.id === selectedTenantId) ?? overview?.tenants[0];
  const tenantId = tenant?.id;
  const isDemo = Boolean(overview?.simulated || tenant?.agentStatus === "simulated");
  const isDraftOnly = tenant?.monitoringEnabled === false && !isDemo;
  const ambiguousNotice = ambiguousRunNotice(tenant?.ambiguousRunCount);
  const cursor = cursors[pageIndex] ?? null;

  useEffect(() => {
    if (!tenantId || isDemo || isDraftOnly) return;
    const currentTenantId = tenantId;
    const controller = new AbortController();
    async function loadHistory() {
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const parameters = new URLSearchParams({ tenantId: currentTenantId, limit: "20" });
        if (cursor) parameters.set("cursor", cursor);
        const response = await fetch(`/api/pipelines/runs?${parameters}`, { cache: "no-store", signal: controller.signal });
        const result: HistoryPage & { error?: string } = await response.json();
        if (!response.ok) throw new Error(result.error ?? `Não foi possível carregar o histórico (HTTP ${response.status}).`);
        if (!Array.isArray(result.runs) || result.tenantId !== currentTenantId) throw new Error("Resposta inválida do histórico.");
        setPage(result);
      } catch (cause) {
        if (!controller.signal.aborted) { setPage(null); setHistoryError(cause instanceof Error ? cause.message : "Falha ao carregar histórico."); }
      } finally {
        if (!controller.signal.aborted) setHistoryLoading(false);
      }
    }
    void loadHistory();
    return () => controller.abort();
  }, [tenantId, isDemo, isDraftOnly, cursor, reloadToken]);

  const rows: RunSummary[] = isDemo && tenant?.lastRun
    ? [{ id: tenant.lastRun.id, tenantId: tenant.id, status: tenant.lastRun.status, startedAt: tenant.lastRun.startedAt, endedAt: tenant.lastRun.endedAt, jobCount: tenant.lastRun.jobs.length, evidence: tenant.lastRun.evidence, source: tenant.lastRun.source, verification: tenant.lastRun.verification }]
    : page?.runs ?? [];
  const visible = rows.filter((run) => !query || run.id.toLocaleLowerCase("pt-BR").includes(query.toLocaleLowerCase("pt-BR")));
  const loading = overviewLoading || (Boolean(tenantId) && !isDemo && !isDraftOnly && (historyLoading || (!historyError && page?.tenantId !== tenantId)));
  const error = overviewError ?? (!isDemo && !isDraftOnly ? historyError : null);
  const chooseTenant = (id: string) => { setSelectedTenantId(id); setCursors([null]); setPageIndex(0); setPage(null); setHistoryLoading(true); setHistoryError(null); setBackgroundIssue(null); setQuery(""); };

  useEffect(() => {
    if (!tenantId || isDemo || isDraftOnly || pageIndex !== 0 || loading || page?.tenantId !== tenantId) return;
    let active = true;
    let pending = false;
    let currentRequest: AbortController | null = null;
    const refresh = async () => {
      if (document.visibilityState !== "visible" || pending) return;
      pending = true;
      const controller = new AbortController();
      currentRequest = controller;
      const timeout = window.setTimeout(() => controller.abort(), 15_000);
      try {
        const [overviewResponse, historyResponse] = await Promise.all([
          fetch("/api/pipelines/overview", { cache: "no-store", signal: controller.signal }),
          fetch(`/api/pipelines/runs?${new URLSearchParams({ tenantId, limit: "20" })}`, { cache: "no-store", signal: controller.signal }),
        ]);
        if (!overviewResponse.ok || !historyResponse.ok) throw new Error("Resposta indisponível.");
        const [freshOverview, freshHistory]: [OverviewView, HistoryPage] = await Promise.all([overviewResponse.json(), historyResponse.json()]);
        if (!Array.isArray(freshOverview.tenants) || freshHistory.tenantId !== tenantId || !Array.isArray(freshHistory.runs)) throw new Error("Resposta inválida.");
        if (!active || controller.signal.aborted) return;
        setOverview(freshOverview);
        setPage(freshHistory);
        setBackgroundIssue(null);
      } catch {
        if (active) setBackgroundIssue("A atualização automática falhou; o histórico exibido pode estar desatualizado.");
      } finally {
        window.clearTimeout(timeout);
        if (currentRequest === controller) currentRequest = null;
        pending = false;
      }
    };
    const timer = window.setInterval(() => { void refresh(); }, 30_000);
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; currentRequest?.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [tenantId, isDemo, isDraftOnly, pageIndex, loading, page?.tenantId]);

  return <main className="brand-page min-h-[calc(100vh-4rem)] min-w-0 px-4 pb-8 pt-4 md:px-7 md:pt-5">
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div><p className="text-[.6875rem] font-semibold uppercase tracking-[.14em] text-[#ffb03f]">OPERAÇÃO</p><h1 className="mt-1 text-xl font-semibold text-[#f5f0e7]">Execuções</h1><p className="mt-1 text-xs text-[#b9b6b1]">Histórico observado do cliente selecionado.</p></div>
        <button type="button" disabled={loading} onClick={() => { setBackgroundIssue(null); setReloadToken((value) => value + 1); }} className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7] hover:border-[#ffb03f]/50 disabled:opacity-50"><RefreshCcw className={"size-3.5 " + (loading ? "animate-spin" : "")} />Atualizar</button>
      </header>
      {overview && overview.tenants.length > 0 && <div className="flex flex-wrap items-center gap-2"><label htmlFor="pipeline-run-tenant" className="text-xs font-semibold text-[#b9b6b1]">Cliente</label><select id="pipeline-run-tenant" value={tenant?.id ?? ""} onChange={(event) => chooseTenant(event.target.value)} className="max-w-full rounded-lg border border-white/15 bg-[#222327] px-3 py-2 text-sm text-[#f5f0e7] focus:border-[#ffb03f]">{overview.tenants.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><span className="rounded-md border border-white/10 px-2.5 py-1.5 text-xs text-[#b9b6b1]">{isDemo ? "Dados de exemplo" : "Histórico observado"}</span></div>}
      {backgroundIssue && !loading && <p role="status" className="rounded-lg border border-[#ffb03f]/25 bg-[#ffb03f]/[.05] px-3 py-2 text-xs text-[#ffcb7f]">{backgroundIssue}</p>}
      {!loading && !error && ambiguousNotice && <p role="status" className="rounded-lg border border-[#ffb03f]/20 bg-[#ffb03f]/[.04] px-3 py-2 text-xs text-[#d9c4a2]">{ambiguousNotice}</p>}
      <div className="relative max-w-sm"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#92918f]" aria-hidden="true" /><input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Buscar execução nesta página" placeholder="Buscar execução nesta página" className="h-10 w-full rounded-lg border border-white/15 bg-[#222327] pl-9 pr-3 text-sm text-[#f5f0e7] placeholder:text-[#92918f] focus:border-[#ffb03f]" /></div>
      {loading ? <div className="brand-admin-panel space-y-3 p-4" role="status" aria-label="Carregando execuções"><div className="brand-skeleton h-8 w-full rounded" /><div className="brand-skeleton h-12 w-full rounded" /></div>
        : error ? <div className="brand-admin-panel p-4 text-sm text-[#ff9186]" role="alert">{error}<button type="button" onClick={() => setReloadToken((value) => value + 1)} className="ml-3 rounded border border-white/20 px-2 py-1 text-[#f5f0e7]">Tentar novamente</button></div>
        : !tenant ? <div className="brand-admin-panel p-5 text-sm text-[#b9b6b1]">Nenhum cliente disponível.</div>
        : visible.length === 0 ? <div className="brand-admin-panel p-5 text-sm text-[#b9b6b1]">{isDraftOnly ? "O monitoramento deste cliente ainda não está habilitado. O flow e os rascunhos já podem ser consultados." : query ? "Nenhuma execução nesta página corresponde à busca." : isDemo ? "Nenhuma execução de exemplo disponível." : ambiguousNotice ? "Nenhuma execução com início confiável nesta página do histórico." : "Ainda não há execuções observadas no histórico deste cliente."}</div>
        : <section className="brand-admin-panel overflow-x-auto" aria-label="Histórico de execuções"><table className="w-full min-w-[44rem] border-collapse text-left text-sm"><thead className="border-b border-white/10 bg-[#202126] text-xs text-[#a8a7a5]"><tr><th className="px-4 py-3 font-medium">Execução</th><th className="px-4 py-3 font-medium">Estado</th><th className="px-4 py-3 font-medium">Início</th><th className="px-4 py-3 font-medium">Fim</th><th className="px-4 py-3 font-medium">Jobs</th><th className="px-4 py-3 font-medium">ETL / Gateway</th><th className="px-4 py-3 font-medium">Detalhe</th></tr></thead><tbody>{visible.map((run) => <tr key={run.id} className="border-b border-white/[.07] last:border-0 hover:bg-white/[.03]"><td className="px-4 py-3 font-medium text-[#f5f0e7]"><span className="block max-w-[14rem] truncate" title={run.id}>{run.id}</span><span className="mt-1 block text-xs font-normal text-[#b9b6b1]">{runSourceLabel(run.source)}</span></td><td className="px-4 py-3">{runStatus(run, isDemo)}</td><td className="px-4 py-3 text-[#b9b6b1]">{formatDate(run.startedAt)}</td><td className="px-4 py-3 text-[#b9b6b1]">{formatDate(run.endedAt)}</td><td className="px-4 py-3">{run.jobCount}</td><td className="px-4 py-3 text-[#b9b6b1]"><span className="block">ETL: {etlLabel(run, isDemo)}</span><span className="block">Gateway: {gatewayLabel(run, isDemo)}</span>{run.verification?.inconsistent && <span className="block text-[#ffb03f]">Evidências divergentes</span>}</td><td className="px-4 py-3"><Link href={`/pipelines/runs/${encodeURIComponent(run.id)}?tenantId=${encodeURIComponent(tenant.id)}`} className="inline-flex items-center gap-1 font-medium text-[#ffb03f] hover:underline">Abrir <ArrowRight className="size-3.5" /></Link></td></tr>)}</tbody></table></section>}
      {!isDemo && !isDraftOnly && tenant && !error && !loading && <div className="flex items-center justify-between gap-3 text-xs text-[#b9b6b1]"><span>Página {pageIndex + 1} · até 20 execuções por página</span><div className="flex gap-2"><button type="button" disabled={pageIndex === 0} onClick={() => { setPage(null); setHistoryLoading(true); setPageIndex((index) => index - 1); }} className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-3 py-2 disabled:opacity-40"><ChevronLeft className="size-3.5" />Anterior</button><button type="button" disabled={!page?.nextCursor} onClick={() => { if (!page?.nextCursor) return; setCursors((current) => [...current.slice(0, pageIndex + 1), page.nextCursor]); setPage(null); setHistoryLoading(true); setPageIndex((index) => index + 1); }} className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-3 py-2 disabled:opacity-40">Próxima<ChevronRight className="size-3.5" /></button></div></div>}
    </div>
  </main>;
}
