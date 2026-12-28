"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Database, Layers3, RefreshCcw, Search, Workflow } from "lucide-react";
import { PipelinesCoverage, type CoverageView } from "./PipelinesCoverage";
import { PipelinesDatabaseSchema } from "./PipelinesDatabaseSchema";
import { PipelineJobPreview } from "./PipelineJobPreview";
import { usePipelineTenant } from "./usePipelineTenant";

type InventoryJob = {
  id: string;
  name: string;
  source: string | null;
  stgTable: string | null;
  mappingName: string | null;
};
type InventoryMapping = {
  id: string;
  name: string;
  fieldCount: number;
  sourceFields: string[];
  targetFields: string[];
};
type Inventory = {
  tenantId: string;
  status: "available" | "stale" | "unavailable";
  capturedAt: string | null;
  receivedAt: string | null;
  jobs: InventoryJob[];
  mappings: InventoryMapping[];
};

const demoTenant = "DEMO_ISOLADA";

function stamp(value: string | null) {
  if (!value) return "Não disponível";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString("pt-BR") : "Não disponível";
}

function matches(terms: Array<string | number | null>, query: string) {
  return terms.some((part) => String(part ?? "").toLocaleLowerCase("pt-BR").includes(query));
}

function inventoryValid(value: unknown, tenantId: string): value is Inventory {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<Inventory>;
  return item.tenantId === tenantId && ["available", "stale", "unavailable"].includes(item.status ?? "") && Array.isArray(item.jobs) && Array.isArray(item.mappings);
}

function coverageValid(value: unknown, tenantId: string): value is CoverageView {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<CoverageView>;
  if (item.tenantId !== tenantId || !["unknown", "no_snapshot", "available", "ambiguous"].includes(item.status ?? "") || !item.counts || !Array.isArray(item.jobs)) return false;
  return [item.counts.catalogJobs, item.counts.matched, item.counts.notObserved, item.counts.ambiguous, item.counts.unlistedObserved].every((count) => Number.isSafeInteger(count) && count >= 0);
}

export function PipelinesInventory() {
  const [selectedTenantId, setTenantId] = usePipelineTenant();
  const [tenantIds, setTenantIds] = useState<string[]>([]);
  const [inventoryEnabledIds, setInventoryEnabledIds] = useState<string[]>([]);
  const tenantId = selectedTenantId === demoTenant || tenantIds.includes(selectedTenantId) ? selectedTenantId : tenantIds[0] ?? demoTenant;
  const [tenantsLoading, setTenantsLoading] = useState(true);
  const [tenantsError, setTenantsError] = useState<string | null>(null);
  const [tenantsReload, setTenantsReload] = useState(0);
  const [storedInventory, setInventory] = useState<Inventory | null>(null);
  const inventory = storedInventory?.tenantId === tenantId ? storedInventory : null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"jobs" | "mappings">("jobs");
  const [expandedMapping, setExpandedMapping] = useState<string | null>(null);
  const [previewJobId, setPreviewJobId] = useState<string | null>(null);
  const [localPreview, setLocalPreview] = useState<{ tenantId: string; enabled: boolean; allowedJobs: string[] } | null>(null);
  const [agentOnline, setAgentOnline] = useState<boolean | null>(null);
  const [storedCoverage, setCoverage] = useState<CoverageView | null>(null);
  const coverage = storedCoverage?.tenantId === tenantId ? storedCoverage : null;
  const [coverageLoading, setCoverageLoading] = useState(false);
  const [coverageError, setCoverageError] = useState<string | null>(null);
  const [coverageReload, setCoverageReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function loadTenants() {
      setTenantsLoading(true);
      setTenantsError(null);
      try {
        const [inventoryResponse, draftsResponse] = await Promise.all([
          fetch("/api/pipelines/inventory", { cache: "no-store", signal: controller.signal }),
          fetch("/api/pipelines/flows/tenants", { cache: "no-store", signal: controller.signal }),
        ]);
        const inventoryPayload: { tenants?: string[]; error?: string } = await inventoryResponse.json().catch(() => ({}));
        const draftsPayload: { tenants?: string[]; error?: string } = await draftsResponse.json().catch(() => ({}));
        if (!inventoryResponse.ok || !draftsResponse.ok) throw new Error(inventoryPayload.error || draftsPayload.error || "Não foi possível listar os clientes.");
        if (!Array.isArray(inventoryPayload.tenants) || !Array.isArray(draftsPayload.tenants)) throw new Error("Resposta inválida da lista de clientes.");
        const valid = (item: unknown): item is string => typeof item === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(item) && item !== demoTenant;
        const enabled = inventoryPayload.tenants.filter(valid);
        const allowed = [...new Set([...enabled, ...draftsPayload.tenants.filter(valid)])].sort();
        if (controller.signal.aborted) return;
        setInventoryEnabledIds(enabled);
        setTenantIds(allowed);
      } catch (cause) {
        if (!controller.signal.aborted) setTenantsError(cause instanceof Error ? cause.message : "Falha ao listar os clientes.");
      } finally {
        if (!controller.signal.aborted) setTenantsLoading(false);
      }
    }
    void loadTenants();
    return () => controller.abort();
  }, [tenantsReload]);

  useEffect(() => {
    if (!inventoryEnabledIds.includes(tenantId) || tenantsLoading) { setLoading(false); setInventory(null); setError(null); return; }
    const controller = new AbortController();
    async function load() {
      setInventory(null);
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/pipelines/inventory?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        const payload: Inventory | { error?: string } = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error("error" in payload && payload.error ? payload.error : `Não foi possível carregar o inventário (HTTP ${response.status}).`);
        if (!inventoryValid(payload, tenantId)) throw new Error("Resposta inválida do inventário.");
        if (!controller.signal.aborted) setInventory(payload);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Falha ao carregar o inventário.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [tenantId, inventoryEnabledIds, tenantsLoading, reload]);

  useEffect(() => {
    if (!inventoryEnabledIds.includes(tenantId) || tenantsLoading) return;
    const controller = new AbortController();
    async function loadPreviewCapability() {
      try {
        const response = await fetch(`/api/pipelines/local-preview?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        const payload: { enabled?: boolean; allowedJobs?: string[] } = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(payload.allowedJobs)) return;
        if (!controller.signal.aborted) setLocalPreview({ tenantId, enabled: payload.enabled === true, allowedJobs: payload.allowedJobs });
      } catch { /* A lista observada continua disponível sem a prévia local. */ }
    }
    void loadPreviewCapability();
    return () => controller.abort();
  }, [tenantId, inventoryEnabledIds, tenantsLoading]);

  useEffect(() => {
    if (!inventoryEnabledIds.includes(tenantId) || tenantsLoading) { setCoverage(null); setCoverageLoading(false); setCoverageError(null); return; }
    const controller = new AbortController();
    async function loadCoverage() {
      setCoverage(null);
      setCoverageLoading(true);
      setCoverageError(null);
      try {
        const response = await fetch(`/api/pipelines/coverage?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        const payload: CoverageView | { error?: string } = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error("error" in payload && payload.error ? payload.error : `Não foi possível carregar a cobertura (HTTP ${response.status}).`);
        if (!coverageValid(payload, tenantId)) throw new Error("Resposta inválida da cobertura.");
        if (!controller.signal.aborted) setCoverage(payload);
      } catch (cause) {
        if (!controller.signal.aborted) setCoverageError(cause instanceof Error ? cause.message : "Falha ao carregar a cobertura.");
      } finally {
        if (!controller.signal.aborted) setCoverageLoading(false);
      }
    }
    void loadCoverage();
    return () => controller.abort();
  }, [tenantId, inventoryEnabledIds, tenantsLoading, reload, coverageReload]);

  useEffect(() => {
    if (!tenantIds.includes(tenantId) || tenantsLoading) { setAgentOnline(null); return; }
    const controller = new AbortController();
    async function loadAgent() {
      try {
        const response = await fetch("/api/pipelines/overview", { cache: "no-store", signal: controller.signal });
        if (!response.ok) return;
        const payload: { tenants?: Array<{ id?: string; agentStatus?: string }> } = await response.json();
        const tenant = payload.tenants?.find((item) => item.id === tenantId);
        if (!controller.signal.aborted) setAgentOnline(tenant?.agentStatus === "online" ? true : tenant?.agentStatus === "offline" ? false : null);
      } catch { if (!controller.signal.aborted) setAgentOnline(null); }
    }
    void loadAgent();
    return () => controller.abort();
  }, [tenantId, tenantIds, tenantsLoading, reload]);

  const normalizedQuery = query.trim().toLocaleLowerCase("pt-BR");
  const jobs = useMemo(() => (inventory?.jobs ?? []).filter((job) => matches([job.id, job.name, job.source, job.stgTable, job.mappingName], normalizedQuery)), [inventory, normalizedQuery]);
  const mappings = useMemo(() => (inventory?.mappings ?? []).filter((mapping) => matches([mapping.id, mapping.name, mapping.fieldCount, ...mapping.sourceFields, ...mapping.targetFields], normalizedQuery)), [inventory, normalizedQuery]);
  const previewJobs = localPreview?.tenantId === tenantId && localPreview.enabled ? new Set(localPreview.allowedJobs) : new Set<string>();
  const visibleCount = tab === "jobs" ? jobs.length : mappings.length;
  const totalCount = tab === "jobs" ? inventory?.jobs.length ?? 0 : inventory?.mappings.length ?? 0;

  return <main className="brand-page min-h-[calc(100vh-4rem)] px-4 pb-6 pt-4 md:px-6">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
      <div className="flex min-w-0 items-center gap-3"><span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#ffb03f]/10 text-[#ffb03f]"><Database className="size-4.5" aria-hidden="true" /></span><div><p className="text-[.625rem] font-semibold uppercase tracking-[.14em] text-[#ffb03f]">PIPELINES / INVENTÁRIO</p><h1 className="text-xl font-semibold tracking-tight text-[#f5f0e7]">Jobs e mappings</h1></div></div>
      <div className="flex flex-wrap items-center gap-2"><label htmlFor="pipeline-inventory-tenant" className="text-xs text-[#b9b6b1]">Cliente</label><select id="pipeline-inventory-tenant" value={tenantId} disabled={tenantsLoading || !!tenantsError} onChange={(event) => { setTenantId(event.target.value); setQuery(""); setExpandedMapping(null); setPreviewJobId(null); }} className="rounded-lg border border-white/15 bg-[#202126] px-3 py-2 text-xs text-[#f5f0e7] outline-none focus:border-[#ffb03f] disabled:opacity-50">{tenantsLoading && <option value="">Carregando clientes...</option>}{tenantIds.map((id) => <option key={id} value={id}>{id}</option>)}<option value={demoTenant}>Demonstração</option></select><button type="button" onClick={() => setReload((value) => value + 1)} disabled={loading || tenantsLoading || !inventoryEnabledIds.includes(tenantId)} aria-label="Atualizar inventário" title="Atualizar inventário" className="rounded-lg border border-white/15 p-2 text-[#b9b6b1] hover:border-[#ffb03f]/50 hover:text-[#ffb03f] disabled:opacity-40"><RefreshCcw className={`size-4 ${loading ? "animate-spin" : ""}`} /></button></div>
    </div>

    {!tenantsLoading && !tenantsError && tenantId !== demoTenant && <div className="mt-4"><PipelinesDatabaseSchema tenantId={tenantId} /></div>}
    {!tenantsLoading && !tenantsError && inventoryEnabledIds.includes(tenantId) && <PipelinesCoverage coverage={coverage} loading={coverageLoading} error={coverageError} onRetry={() => setCoverageReload((value) => value + 1)} />}

    {tenantsLoading ? <div role="status" aria-label="Carregando clientes" className="mt-5 space-y-3"><div className="brand-skeleton h-14 rounded-xl" /><div className="brand-skeleton h-80 rounded-xl" /></div>
      : tenantsError ? <section role="alert" className="mt-5 max-w-xl rounded-xl border border-[#ff9186]/30 bg-[#382321] p-5"><h2 className="text-sm font-semibold text-[#ffd0ca]">Falha ao listar clientes</h2><p className="mt-2 text-sm text-[#ffd0ca]/80">{tenantsError}</p><button type="button" onClick={() => setTenantsReload((value) => value + 1)} className="mt-4 rounded-lg border border-[#ff9186]/40 px-3 py-2 text-xs text-[#ffd0ca] hover:bg-white/5">Tentar novamente</button></section>
      : tenantId === demoTenant ? <section className="mt-5 rounded-xl border border-white/10 bg-[#202126] p-5"><div className="flex items-start gap-3"><Workflow className="mt-0.5 size-5 shrink-0 text-[#ffb03f]" /><div><h2 className="text-sm font-semibold">Cliente de demonstração</h2><p className="mt-1 text-sm text-[#b9b6b1]">Os jobs e mappings fictícios são configurados dentro dos flows de demonstração.</p><Link href="/pipelines/flows" className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#ffb03f] hover:underline">Abrir editor de flows<ArrowRight className="size-3.5" /></Link></div></div></section>
      : loading && !inventory ? <div role="status" aria-label="Carregando jobs e mappings" className="mt-5 space-y-3"><div className="brand-skeleton h-14 rounded-xl" /><div className="brand-skeleton h-11 rounded-xl" /><div className="brand-skeleton h-80 rounded-xl" /></div>
        : error ? <section role="alert" className="mt-5 max-w-xl rounded-xl border border-[#ff9186]/30 bg-[#382321] p-5"><h2 className="text-sm font-semibold text-[#ffd0ca]">Falha ao carregar o inventário</h2><p className="mt-2 text-sm text-[#ffd0ca]/80">{error}</p><button type="button" onClick={() => setReload((value) => value + 1)} className="mt-4 rounded-lg border border-[#ff9186]/40 px-3 py-2 text-xs text-[#ffd0ca] hover:bg-white/5">Tentar novamente</button></section>
          : !inventory || inventory.status === "unavailable" ? <section role="status" className="mt-5 max-w-xl rounded-xl border border-white/10 bg-[#202126] p-5"><h2 className="text-sm font-semibold">Inventário ainda não disponível</h2><p className="mt-2 text-sm text-[#b9b6b1]">{inventoryEnabledIds.includes(tenantId) ? "O agente local ainda não enviou a lista sanitizada de jobs e mappings." : "O inventário deste cliente ainda não está habilitado. Consulte o flow e os rascunhos de configuração."}</p>{agentOnline === false && <p className="mt-2 text-xs text-[#ffb3aa]">A ponte local também está sem atualização recente.</p>}</section>
            : <>
              {agentOnline === false && <div role="status" className="mt-4 rounded-lg border border-[#ff9186]/30 bg-[#ff9186]/[.06] px-3 py-2 text-xs text-[#f0b6ae]">Ponte local sem atualização recente. O inventário salvo continua disponível para consulta, mas pode estar desatualizado.</div>}
              {inventory.status === "stale" && <div role="status" className="mt-4 rounded-lg border border-[#ffb03f]/30 bg-[#ffb03f]/[.06] px-3 py-2 text-xs text-[#e2c79c]">Inventário desatualizado: a última captura foi há mais de 24 horas. Confira a ponte local antes de usar esta lista para operar.</div>}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#202126] p-1" role="group" aria-label="Tipo de inventário"><button type="button" aria-pressed={tab === "jobs"} onClick={() => setTab("jobs")} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${tab === "jobs" ? "bg-[#ffb03f]/10 text-[#ffb03f]" : "text-[#b9b6b1] hover:text-[#f5f0e7]"}`}>Jobs <span className="ml-1 opacity-70">{inventory.jobs.length}</span></button><button type="button" aria-pressed={tab === "mappings"} onClick={() => setTab("mappings")} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${tab === "mappings" ? "bg-[#ffb03f]/10 text-[#ffb03f]" : "text-[#b9b6b1] hover:text-[#f5f0e7]"}`}>Mappings <span className="ml-1 opacity-70">{inventory.mappings.length}</span></button></div><label className="relative block min-w-[14rem] flex-1 sm:max-w-xs"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#92918f]" aria-hidden="true" /><span className="sr-only">Buscar jobs e mappings</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar nome, tabela ou campo" className="w-full rounded-lg border border-white/15 bg-[#202126] py-2 pl-9 pr-3 text-xs text-[#f5f0e7] outline-none placeholder:text-[#888682] focus:border-[#ffb03f]" /></label></div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[.6875rem] text-[#aaa8a3]"><span>{visibleCount} de {totalCount} {tab === "jobs" ? "jobs" : "mappings"}</span><span>Capturado {stamp(inventory.capturedAt)} · recebido {stamp(inventory.receivedAt)}</span></div>
              <section className="mt-2 overflow-hidden rounded-xl border border-white/10 bg-[#202126]" aria-label={tab === "jobs" ? "Lista de jobs" : "Lista de mappings"}>
                {visibleCount === 0 ? <div className="p-8 text-center"><Layers3 className="mx-auto size-6 text-[#92918f]" /><p className="mt-2 text-sm font-medium">{normalizedQuery ? "Nenhum resultado para esta busca" : `Nenhum ${tab === "jobs" ? "job" : "mapping"} no inventário`}</p><p className="mt-1 text-xs text-[#aaa8a3]">{normalizedQuery ? "Tente outro nome, tabela ou campo." : "A lista será preenchida após a próxima captura do agente."}</p></div>
                  : tab === "jobs" ? <div className="max-h-[calc(100vh-17rem)] min-h-0 overflow-auto"><table className="w-full min-w-[43rem] border-collapse text-left text-xs"><thead className="sticky top-0 z-10 bg-[#292a30] text-[#aaa8a3]"><tr><th className="px-4 py-3 font-semibold">Job</th><th className="px-4 py-3 font-semibold">Tipo</th><th className="px-4 py-3 font-semibold">Tabela STG</th><th className="px-4 py-3 font-semibold">Mapping</th><th className="px-4 py-3 font-semibold">Teste local</th></tr></thead><tbody>{jobs.map((job) => <Fragment key={job.id}><tr className="border-t border-white/[.07] hover:bg-white/[.035]"><td className="max-w-[22rem] px-4 py-3"><span className="block truncate font-semibold text-[#f5f0e7]" title={job.name}>{job.name}</span><span className="block truncate text-[.625rem] text-[#92918f]" title={job.id}>{job.id}</span></td><td className="max-w-[14rem] truncate px-4 py-3 text-[#d2cec7]" title={job.source ?? undefined}>{job.source || "—"}</td><td className="max-w-[14rem] truncate px-4 py-3 font-mono text-[#d2cec7]" title={job.stgTable ?? undefined}>{job.stgTable || "—"}</td><td className="max-w-[14rem] truncate px-4 py-3 text-[#d2cec7]" title={job.mappingName ?? undefined}>{job.mappingName || "—"}</td><td className="px-4 py-3">{previewJobs.has(job.name) ? <button type="button" aria-expanded={previewJobId === job.id} onClick={() => setPreviewJobId((current) => current === job.id ? null : job.id)} className="whitespace-nowrap rounded-lg border border-[#ffb03f]/40 px-2.5 py-1.5 font-semibold text-[#ffcb7f] hover:bg-[#ffb03f]/10">{previewJobId === job.id ? "Fechar prévia" : "Testar API"}</button> : <span className="text-[#777672]" title="Prévia local não habilitada para este job">—</span>}</td></tr>{previewJobId === job.id && previewJobs.has(job.name) && <tr className="border-t border-white/10 bg-[#1a1b20]"><td colSpan={5} className="px-4 py-4"><div className="mx-auto max-w-5xl"><PipelineJobPreview key={`${tenantId}:${job.id}`} tenantId={tenantId} jobName={job.name} /></div></td></tr>}</Fragment>)}</tbody></table></div>
                    : <div className="max-h-[calc(100vh-17rem)] min-h-0 overflow-y-auto"><ul className="divide-y divide-white/[.07]">{mappings.map((mapping) => <li key={mapping.id}><button type="button" aria-expanded={expandedMapping === mapping.id} onClick={() => setExpandedMapping((current) => current === mapping.id ? null : mapping.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[.035]"><span className="min-w-0"><span className="block truncate text-xs font-semibold text-[#f5f0e7]" title={mapping.name}>{mapping.name}</span><span className="block truncate text-[.625rem] text-[#92918f]" title={mapping.id}>{mapping.id}</span></span><span className="shrink-0 text-[.6875rem] text-[#b9b6b1]">{mapping.fieldCount} campos · {expandedMapping === mapping.id ? "Recolher" : "Ver campos"}</span></button>{expandedMapping === mapping.id && <div className="grid gap-3 border-t border-white/[.07] bg-[#1a1b20] px-4 py-4 sm:grid-cols-2"><div><p className="mb-2 text-[.625rem] font-semibold uppercase tracking-[.12em] text-[#ffb03f]">Origem</p><div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">{mapping.sourceFields.length ? mapping.sourceFields.map((field) => <code key={field} className="rounded border border-white/10 bg-white/[.04] px-2 py-1 text-[.6875rem] text-[#d2cec7]">{field}</code>) : <span className="text-xs text-[#92918f]">Nenhum campo informado</span>}</div></div><div><p className="mb-2 text-[.625rem] font-semibold uppercase tracking-[.12em] text-[#ffb03f]">Destino</p><div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">{mapping.targetFields.length ? mapping.targetFields.map((field) => <code key={field} className="rounded border border-white/10 bg-white/[.04] px-2 py-1 text-[.6875rem] text-[#d2cec7]">{field}</code>) : <span className="text-xs text-[#92918f]">Nenhum campo informado</span>}</div></div></div>}</li>)}</ul></div>}
              </section>
            </>}
  </main>;
}
