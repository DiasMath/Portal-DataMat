"use client";

import { ChevronDown, RefreshCcw } from "lucide-react";

export type CoverageView = {
  tenantId: string;
  status: "unknown" | "no_snapshot" | "available" | "ambiguous";
  inventoryCapturedAt: string | null;
  snapshotReceivedAt: string | null;
  counts: { catalogJobs: number; matched: number; notObserved: number; ambiguous: number; unlistedObserved: number };
  jobs: Array<{ id: string; name: string; observation: "observed" | "not_observed" | "ambiguous" | "unknown" }>;
};

const observationLabels: Record<CoverageView["jobs"][number]["observation"], string> = {
  observed: "Observado no log",
  not_observed: "Não observado",
  ambiguous: "Associação ambígua",
  unknown: "Sem evidência suficiente",
};

function stamp(value: string | null) {
  if (!value) return "sem horário";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString("pt-BR") : "sem horário";
}

export function PipelinesCoverage({ coverage, loading, error, onRetry }: {
  coverage: CoverageView | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  return <section aria-label="Cobertura do catálogo" className="mt-4 rounded-xl border border-white/10 bg-[#202126] px-3 py-3 sm:px-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="text-xs font-semibold text-[#f5f0e7]">Cobertura do catálogo</h2><p className="mt-0.5 text-[.6875rem] text-[#aaa8a3]">Comparação de nomes com a última run observada; ausência não indica falha.</p></div>
      <button type="button" onClick={onRetry} disabled={loading} aria-label="Atualizar cobertura" title="Atualizar cobertura" className="rounded-lg p-1.5 text-[#b9b6b1] hover:bg-white/10 hover:text-[#ffb03f] disabled:opacity-40"><RefreshCcw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /></button>
    </div>
    {loading && !coverage ? <div role="status" className="mt-3 flex gap-2"><div className="brand-skeleton h-10 flex-1 rounded-md" /><div className="brand-skeleton h-10 flex-1 rounded-md" /><div className="brand-skeleton h-10 flex-1 rounded-md" /></div>
      : error ? <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#ff9186]/25 bg-[#ff9186]/[.05] px-3 py-2 text-xs text-[#ffb3aa]"><span>{error}</span><button type="button" onClick={onRetry} className="font-semibold underline">Tentar novamente</button></div>
        : !coverage || coverage.status === "unknown" ? <p role="status" className="mt-3 text-xs text-[#b9b6b1]">Ainda não há evidência suficiente para comparar o inventário com o log.</p>
          : coverage.status === "no_snapshot" ? <p role="status" className="mt-3 text-xs text-[#b9b6b1]">O catálogo está disponível, mas nenhuma run foi observada no log para este cliente.</p>
            : <>
              {coverage.status === "ambiguous" && <p role="status" className="mt-3 text-xs text-[#e2c79c]">Há nomes ambíguos. A comparação não confirma a identidade desses jobs.</p>}
              <div className="mt-3 grid grid-cols-2 gap-2 text-[.6875rem] sm:grid-cols-4">
                <div className="rounded-lg bg-white/[.04] px-2.5 py-2"><span className="block text-[#aaa8a3]">Observados no log</span><strong className="text-sm text-[#b8e8cc]">{coverage.counts.matched}</strong></div>
                <div className="rounded-lg bg-white/[.04] px-2.5 py-2"><span className="block text-[#aaa8a3]">Não observados</span><strong className="text-sm text-[#f5f0e7]">{coverage.counts.notObserved}</strong></div>
                <div className="rounded-lg bg-white/[.04] px-2.5 py-2"><span className="block text-[#aaa8a3]">Ambíguos</span><strong className="text-sm text-[#e2c79c]">{coverage.counts.ambiguous}</strong></div>
                <div className="rounded-lg bg-white/[.04] px-2.5 py-2"><span className="block text-[#aaa8a3]">Fora do catálogo</span><strong className="text-sm text-[#d2cec7]">{coverage.counts.unlistedObserved}</strong></div>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[.625rem] text-[#92918f]"><span>{coverage.counts.catalogJobs} jobs no catálogo</span><span>Inventário {stamp(coverage.inventoryCapturedAt)} · snapshot {stamp(coverage.snapshotReceivedAt)}</span></div>
              {coverage.jobs.length > 0 && <details className="group mt-2 border-t border-white/10 pt-2"><summary className="flex cursor-pointer list-none items-center gap-1 text-[.6875rem] font-medium text-[#ffb03f]">Ver comparação por job <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" /></summary><ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">{coverage.jobs.map((job) => <li key={job.id} className="flex items-center justify-between gap-3 rounded-md bg-white/[.025] px-2.5 py-1.5 text-[.6875rem]"><span className="min-w-0 truncate text-[#d2cec7]" title={job.name}>{job.name}</span><span className="shrink-0 text-[#aaa8a3]">{observationLabels[job.observation]}</span></li>)}</ul></details>}
            </>}
  </section>;
}
