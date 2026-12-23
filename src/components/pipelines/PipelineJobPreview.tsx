"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Clock3, Play, RefreshCcw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

type Command = {
  id: string;
  mode: string;
  executionMode?: string;
  job: string | null;
  rows: number | null;
  state: "queued" | "claimed" | "started" | "finished" | "rejected" | "unknown";
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  outcome: string | null;
};
type Queue = {
  mode: string;
  allowedJobs: string[];
  activeCommandId: string | null;
  commands: Command[];
};
const activeStates = new Set<Command["state"]>(["queued", "claimed", "started"]);
const rowOptions = [5, 10, 20];

function elapsed(command: Command, now: number): string {
  const from = Date.parse(command.createdAt);
  const end = command.finishedAt ? Date.parse(command.finishedAt) : activeStates.has(command.state) ? now : NaN;
  if (!Number.isFinite(from) || !Number.isFinite(end) || end < from) return "—";
  const seconds = Math.floor((end - from) / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}` : `${minutes}:${String(rest).padStart(2, "0")}`;
}

function commandState(command: Command): string {
  if (command.state === "queued") return "Na fila";
  if (command.state === "claimed") return "Recebido pelo agente";
  if (command.state === "started") return "Executando prévia";
  if (command.state === "rejected") return "Recusado antes de iniciar";
  if (command.state === "unknown") return "Resultado incerto; verifique o agente";
  return "Finalizado; confira o resultado";
}

export function PipelineJobPreview({ tenantId, jobName }: { tenantId: string; jobName: string }) {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [loading, setLoading] = useState(true);
  const [issue, setIssue] = useState<string | null>(null);
  const [rows, setRows] = useState(10);
  const [confirm, setConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<Command | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    async function load() {
      try {
        const response = await fetch(`/api/pipelines/commands?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        const payload: Queue & { error?: string } = await response.json();
        if (!response.ok) throw new Error(payload.error ?? `Fila indisponível (HTTP ${response.status}).`);
        if (!Array.isArray(payload.commands) || !Array.isArray(payload.allowedJobs)) throw new Error("Resposta inválida da fila.");
        if (!controller.signal.aborted) { setQueue(payload); setIssue(null); }
      } catch (cause) {
        if (!controller.signal.aborted) { setQueue(null); setIssue(cause instanceof Error ? cause.message : "Falha ao consultar a fila."); }
      } finally {
        window.clearTimeout(timeout);
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [tenantId, refresh]);

  const command = (submitted && queue?.commands.find((item) => item.id === submitted.id))
    ?? submitted
    ?? queue?.commands.find((item) => item.mode === "preview" && item.executionMode === "preview_real" && item.job === jobName)
    ?? null;
  const hasActive = Boolean(command && activeStates.has(command.state));
  useEffect(() => {
    if (!hasActive) return;
    const tick = () => { if (!document.hidden) setNow(Date.now()); };
    const poll = () => { if (!document.hidden) setRefresh((value) => value + 1); };
    const clock = window.setInterval(tick, 1000);
    const queueTimer = window.setInterval(poll, 8000);
    document.addEventListener("visibilitychange", poll);
    return () => { window.clearInterval(clock); window.clearInterval(queueTimer); document.removeEventListener("visibilitychange", poll); };
  }, [hasActive]);

  const realEnabled = queue?.mode === "preview_real";
  const jobAllowed = Boolean(queue?.allowedJobs.includes(jobName));
  const canPreview = Boolean(realEnabled && jobAllowed && !queue?.activeCommandId && !hasActive && !loading && !submitting);
  const disabledReason = loading ? "Consultando a fila..."
    : issue ? null
    : !realEnabled ? "Prévia real ainda não habilitada para este cliente."
    : !jobAllowed ? "Este job não foi autorizado para prévia."
    : queue?.activeCommandId || hasActive ? "Há um comando ativo para este cliente."
    : null;

  async function submit() {
    if (!canPreview) return;
    setSubmitting(true);
    setConfirm(false);
    setIssue(null);
    const key = pendingKey ?? crypto.randomUUID();
    setPendingKey(key);
    try {
      const response = await fetch("/api/pipelines/commands", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ tenantId, mode: "preview", job: jobName, rows }),
      });
      const payload: { command?: Command; error?: string } = await response.json();
      if (!response.ok || !payload.command) throw new Error(payload.error ?? `Não foi possível enviar a prévia (HTTP ${response.status}).`);
      setSubmitted(payload.command);
      setPendingKey(null);
      setRefresh((value) => value + 1);
    } catch (cause) {
      setIssue(cause instanceof Error ? cause.message : "Falha ao enviar a prévia. Consulte a fila antes de tentar novamente.");
    } finally {
      setSubmitting(false);
    }
  }

  return <section className="space-y-3 border-t border-white/10 pt-3" aria-label={`Prévia manual de ${jobName}`}>
    <div className="flex items-center justify-between gap-2"><h3 className="font-semibold text-[#f5f0e7]">Prévia manual</h3><button type="button" onClick={() => { setLoading(true); setRefresh((value) => value + 1); }} disabled={loading} title="Atualizar fila" aria-label="Atualizar fila de comandos" className="rounded-md p-1 text-[#b9b6b1] hover:bg-white/10 disabled:opacity-40"><RefreshCcw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /></button></div>
    <p className="text-[#b9b6b1]">Extrai uma amostra pequena deste job, sem inserir no banco.</p>
    <label className="block text-[#b9b6b1]">Limite de linhas<select value={rows} onChange={(event) => setRows(Number(event.target.value))} disabled={!realEnabled || submitting || pendingKey !== null} className="mt-1 block w-full rounded-lg border border-white/15 bg-[#17181c] px-2.5 py-2 text-[#f5f0e7] disabled:opacity-50">{rowOptions.map((value) => <option key={value} value={value}>{value} linhas</option>)}</select></label>
    <button type="button" onClick={() => setConfirm(true)} disabled={!canPreview} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#ffb03f] px-3 py-2 font-semibold text-[#242326] hover:bg-[#ffc16a] disabled:cursor-not-allowed disabled:opacity-40"><Play className="size-3.5" />{submitting ? "Enviando..." : "Iniciar prévia deste job"}</button>
    {disabledReason && <p role="status" className="text-[#b9b6b1]">{disabledReason}</p>}
    {issue && <p role="alert" className="text-[#ffb3aa]">{issue}</p>}
    {command && <div role="status" className="space-y-1 rounded-lg border border-white/10 bg-[#24252a] p-3"><p className="font-semibold text-[#f5f0e7]">{commandState(command)}</p><p className="flex items-center gap-1.5 text-[#b9b6b1]"><Clock3 className="size-3.5" />Tempo desde o envio: <span className="font-mono tabular-nums text-[#f5f0e7]">{elapsed(command, now)}</span></p><p className="text-[#92918f]">{command.job} · {command.rows ?? "—"} linhas</p><p className="text-[#92918f]">O estado da fila não confirma a quantidade extraída. Consulte o log da execução.</p></div>}
    <Link href={`/pipelines/manual?tenantId=${encodeURIComponent(tenantId)}`} className="inline-block text-[#ffb03f] hover:underline">Abrir fila de comandos</Link>
    <Dialog open={confirm} onOpenChange={setConfirm}><DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]"><DialogTitle>Iniciar prévia manual?</DialogTitle><DialogDescription className="text-sm text-[#b9b6b1]">Extrair até {rows} linhas do job “{jobName}” para o cliente {tenantId}? Esta ação pode acessar a origem de dados e gravar log operacional, mas não insere dados de negócio.</DialogDescription><div className="flex justify-end gap-2"><button type="button" onClick={() => setConfirm(false)} className="rounded-lg border border-white/15 px-3 py-2 text-xs">Cancelar</button><button type="button" onClick={() => void submit()} disabled={!canPreview} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] disabled:opacity-40">Confirmar prévia</button></div></DialogContent></Dialog>
  </section>;
}
