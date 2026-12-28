"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { summarizeLocalExtractProgress } from "@/lib/pipelines/local-extract-progress";

export type LocalRunView = {
  id: string;
  tenantId: string;
  target: { type: string; flowId?: string };
  operation: string;
  state: string;
  plannedJobs?: string[];
  events: Array<{ seq: number; at: string; type: string; jobName?: string; rowCount?: number; timingsMs?: { total?: number } }>;
};

function duration(from: string, to: number): string {
  const start = Date.parse(from);
  if (!Number.isFinite(start) || !Number.isFinite(to) || to < start) return "—";
  const seconds = Math.floor((to - start) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function PipelineLocalRunBanner({ run, flowId }: { run: LocalRunView; flowId: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (run.state !== "running") return;
    const tick = () => { if (!document.hidden) setNow(Date.now()); };
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [run.state]);
  const { planned, finished, runningJob: running } = summarizeLocalExtractProgress(run);
  const state = run.state === "running" ? "em andamento" : run.state === "succeeded" ? "encerrada" : run.state === "partial" ? "parcial: etapas ignoradas" : run.state === "failed" ? "com falha" : run.state === "cancelled" ? "cancelada" : "resultado incerto";
  return <div role="status" className="border-b border-[#8cd7ae]/25 bg-[#8cd7ae]/[.05] px-4 py-2 text-[.6875rem] text-[#d2cec7]">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <strong className="text-[#a9e5c2]">Leitura local de amostra · {state}</strong>
      {planned > 0 && <span className="font-mono tabular-nums">{finished}/{planned} jobs API concluídos</span>}
      {running && <span title={running.jobName} className="max-w-[16rem] truncate">Em leitura: {running.jobName} · <span className="font-mono tabular-nums">{duration(running.at, now)}</span></span>}
      <span className="text-[#92918f]">Progresso por jobs; não estima tempo restante.</span>
      <Link href={`/pipelines/manual?tenantId=${encodeURIComponent(run.tenantId)}&flowId=${encodeURIComponent(flowId)}`} className="ml-auto text-[#ffcb7f] hover:underline">Abrir diário da leitura</Link>
    </div>
    {planned > 0 && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10" aria-label={`${finished} de ${planned} jobs API da amostra concluídos`}><div className="h-full rounded-full bg-[#ffb03f] transition-[width] duration-500" style={{ width: `${Math.min(100, 100 * finished / planned)}%` }} /></div>}
  </div>;
}
