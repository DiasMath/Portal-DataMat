"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Database, RefreshCcw } from "lucide-react";
import { PipelinesManifestImport } from "./PipelinesManifestImport";

type ExistingInventory = {
  tenantId: string;
  status: "available" | "stale" | "unavailable";
  capturedAt: string | null;
  jobs: Array<{ id: string }>;
  mappings: Array<{ id: string }>;
};

export function PipelinesExistingConfig({ tenantId, reload, onImported }: { tenantId: string; reload: number; onImported: () => void }) {
  const [inventory, setInventory] = useState<ExistingInventory | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localReload, setLocalReload] = useState(0);

  useEffect(() => {
    if (tenantId !== "LOJAJUNTOS") return;
    const controller = new AbortController();
    async function load() {
      setInventory(null); setError(null); setLoading(true);
      try {
        const response = await fetch(`/api/pipelines/inventory?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        const payload: ExistingInventory & { error?: string } = await response.json().catch(() => ({} as ExistingInventory));
        if (!response.ok || payload.tenantId !== tenantId || !Array.isArray(payload.jobs) || !Array.isArray(payload.mappings)) {
          throw new Error(payload.error || "Não foi possível consultar a configuração existente.");
        }
        if (!controller.signal.aborted) setInventory(payload);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Falha ao consultar a configuração existente.");
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [tenantId, reload, localReload]);

  if (tenantId !== "LOJAJUNTOS") return null;
  const status = inventory?.status === "available" ? "Inventário recente" : inventory?.status === "stale" ? "Inventário desatualizado" : "Inventário indisponível";
  return <section aria-label="Configuração existente da Loja Juntos" className="mt-4 rounded-xl border border-white/10 bg-[#202126] px-4 py-3">
    <div className="flex flex-wrap items-start justify-between gap-2"><div className="flex items-start gap-2"><Database className="mt-0.5 size-4 text-[#ffb03f]" aria-hidden="true" /><div><h2 className="text-sm font-semibold text-[#f5f0e7]">Configuração existente · LOJAJUNTOS</h2><p className="mt-0.5 text-xs text-[#b9b6b1]">Metadados observados da máquina local. Os rascunhos abaixo são editados separadamente.</p></div></div><button type="button" onClick={() => setLocalReload((value) => value + 1)} disabled={loading} aria-label="Atualizar configuração existente" className="rounded-lg border border-white/10 p-1.5 text-[#b9b6b1] hover:text-[#ffb03f] disabled:opacity-40"><RefreshCcw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /></button></div>
    {loading ? <p role="status" className="mt-2 text-xs text-[#b9b6b1]">Lendo inventário...</p> : error ? <p role="alert" className="mt-2 text-xs text-[#ffb3aa]">{error}</p> : inventory ? <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#d2cec7]"><span>{status}</span><span>{inventory.jobs.length} jobs</span><span>{inventory.mappings.length} mappings</span><Link href="/pipelines/jobs" className="inline-flex items-center gap-1 font-semibold text-[#ffb03f] hover:underline">Inspecionar <ArrowRight className="size-3" /></Link></div> : null}
    <p className="mt-2 text-[.6875rem] leading-relaxed text-[#92918f]">O arquivo de parâmetros e medidas do Power BI pertence a uma configuração separada; ele não faz parte dos rascunhos ETL abaixo.</p>
    <PipelinesManifestImport tenantId={tenantId} onImported={onImported} />
  </section>;
}
