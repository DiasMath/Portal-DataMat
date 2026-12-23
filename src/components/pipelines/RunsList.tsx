"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Search } from "lucide-react";
import { formatDate, statusLabel, type OverviewView } from "./model";

export function RunsList() {
  const [data, setData] = useState<OverviewView | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/pipelines/overview", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(`Não foi possível carregar as execuções (HTTP ${response.status}).`);
        const result: OverviewView = await response.json();
        if (!Array.isArray(result.tenants)) throw new Error("Resposta inválida das execuções.");
        setData(result);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Falha ao carregar as execuções.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  const rows = (data?.tenants ?? []).filter((tenant) =>
    !query || `${tenant.name} ${tenant.lastRun?.id ?? ""}`.toLocaleLowerCase("pt-BR").includes(query.toLocaleLowerCase("pt-BR")),
  );

  return (
    <main className="brand-page min-h-[calc(100vh-4rem)] min-w-0 px-4 pb-8 pt-4 md:px-7 md:pt-5">
      <div className="space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <p className="text-[.6875rem] font-semibold uppercase tracking-[.14em] text-[#ffb03f]">OPERAÇÃO</p>
            <h1 className="mt-1 text-xl font-semibold text-[#f5f0e7]">Execuções</h1>
            <p className="mt-1 text-xs text-[#b9b6b1]">Última execução disponível por cliente. O histórico completo será conectado em uma próxima etapa.</p>
          </div>
          {data && <span className="rounded-md border border-white/10 px-2.5 py-1.5 text-xs text-[#b9b6b1]">{data.simulated ? "Dados de exemplo" : "Dados observados"}</span>}
        </header>

        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#92918f]" aria-hidden="true" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Buscar cliente ou execução" placeholder="Buscar cliente ou execução" className="h-10 w-full rounded-lg border border-white/15 bg-[#222327] pl-9 pr-3 text-sm text-[#f5f0e7] placeholder:text-[#92918f] focus:border-[#ffb03f]" />
        </div>

        {loading ? <div className="brand-admin-panel space-y-3 p-4" role="status" aria-label="Carregando execuções"><div className="brand-skeleton h-8 w-full rounded" /><div className="brand-skeleton h-12 w-full rounded" /></div>
          : error ? <div className="brand-admin-panel p-4 text-sm text-[#ff9186]" role="alert">{error}</div>
          : rows.length === 0 ? <div className="brand-admin-panel p-5 text-sm text-[#b9b6b1]">{query ? "Nenhuma execução corresponde à busca." : "Nenhuma execução disponível."}</div>
          : (
            <section className="brand-admin-panel overflow-x-auto" aria-label="Últimas execuções">
              <table className="w-full min-w-[46rem] border-collapse text-left text-sm">
                <thead className="border-b border-white/10 bg-[#202126] text-xs text-[#a8a7a5]">
                  <tr><th className="px-4 py-3 font-medium">Cliente</th><th className="px-4 py-3 font-medium">Execução</th><th className="px-4 py-3 font-medium">Estado</th><th className="px-4 py-3 font-medium">Início</th><th className="px-4 py-3 font-medium">Jobs</th><th className="px-4 py-3 font-medium">Ponte</th><th className="px-4 py-3 font-medium">Detalhe</th></tr>
                </thead>
                <tbody>
                  {rows.map((tenant) => (
                    <tr key={tenant.id} className="border-b border-white/[.07] last:border-0 hover:bg-white/[.03]">
                      <td className="px-4 py-3 font-medium text-[#f5f0e7]">{tenant.name}</td>
                      <td className="px-4 py-3 text-[#b9b6b1]">{tenant.lastRun?.id ?? "Sem execução"}</td>
                      <td className="px-4 py-3">{tenant.lastRun ? statusLabel(tenant.lastRun.status) : "Não disponível"}</td>
                      <td className="px-4 py-3 text-[#b9b6b1]">{formatDate(tenant.lastRun?.startedAt)}</td>
                      <td className="px-4 py-3">{tenant.lastRun?.jobs.length ?? 0}</td>
                      <td className="px-4 py-3 text-[#b9b6b1]">{tenant.agentStatus === "simulated" ? "Sem ponte" : statusLabel(tenant.agentStatus)}</td>
                      <td className="px-4 py-3">{tenant.lastRun && <Link href={`/pipelines/runs/${encodeURIComponent(tenant.lastRun.id)}`} className="inline-flex items-center gap-1 font-medium text-[#ffb03f] hover:underline">Abrir <ArrowRight className="size-3.5" /></Link>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
      </div>
    </main>
  );
}
