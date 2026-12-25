"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Clock3, Play, RefreshCcw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatDate, type OverviewView } from "./model";
import { usePipelineTenant } from "./usePipelineTenant";
import { PipelineLocalExtract } from "./PipelineLocalExtract";
import { PipelinesSheetsPreview } from "./PipelinesSheetsPreview";

type Mode = "validate" | "preview" | "export_excel" | "job_stg" | "procedures_only" | "flow_full";
type Command = {
  id: string; tenantId: string; mode: Mode; job: string | null; rows: number | null;
  state: "queued" | "claimed" | "started" | "finished" | "rejected" | "unknown";
  createdAt: string; expiresAt: string; claimedAt: string | null; startedAt: string | null; finishedAt: string | null; outcome: string | null;
};
type Queue = { tenantId: string; mode: "synthetic"; allowedJobs: string[]; activeCommandId: string | null; commands: Command[] };
const modes: { id: Mode; label: string; impact: string; needsJob: boolean; needsRows: boolean }[] = [
  { id: "validate", label: "Validar", impact: "Valida configurações e conexões. Não carrega STG/DW.", needsJob: false, needsRows: false },
  { id: "preview", label: "Prévia de job", impact: "Lê e mostra amostra; pode gravar log operacional. Não insere dados de negócio.", needsJob: true, needsRows: true },
  { id: "export_excel", label: "Exportar Excel", impact: "Em execução real, grava XLSX na pasta de dados do tenant e pode gravar log. Não insere STG/DW.", needsJob: true, needsRows: true },
  { id: "job_stg", label: "Job para STG", impact: "Em execução real, extrai um job e grava STG; sem refresh Power BI.", needsJob: true, needsRows: false },
  { id: "procedures_only", label: "Só procedures", impact: "Em execução real, atualiza DW via procedures; sem extração.", needsJob: false, needsRows: false },
  { id: "flow_full", label: "Flow completo", impact: "Em execução real, extrai e carrega STG/DW; solicita refresh Power BI se a carga concluir e o gateway estiver configurado.", needsJob: false, needsRows: false },
];
const activeStates = new Set(["queued", "claimed", "started"]);

function elapsed(start: string | null, end: string | null, live: boolean, now: number): string {
  if (!start) return "—";
  const from = Date.parse(start);
  const to = end ? Date.parse(end) : live ? now : NaN;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return "—";
  const seconds = Math.floor((to - from) / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function CommandTimeline({ command, now }: { command: Command; now: number }) {
  const stages = [
    { label: "Na fila", start: command.createdAt, end: command.claimedAt ?? (command.state === "queued" ? null : command.finishedAt), live: command.state === "queued" },
    { label: "Agente", start: command.claimedAt, end: command.startedAt ?? (command.state === "claimed" ? null : command.finishedAt), live: command.state === "claimed" },
    { label: "Execução", start: command.startedAt, end: command.finishedAt, live: command.state === "started" },
  ];
  return <div className="mt-3" aria-label="Tempo por etapa do comando">
    <div className="mb-1.5 flex items-center justify-between text-xs"><span className="text-[#b9b6b1]">Tempo total</span><span className="font-mono tabular-nums text-[#f5f0e7]">{elapsed(command.createdAt, command.finishedAt, activeStates.has(command.state), now)}</span></div>
    <div className="grid gap-1.5 sm:grid-cols-3">
      {stages.map((stage) => <div key={stage.label} className="rounded-md border border-white/10 bg-[#24252a] px-2.5 py-2">
        <div className="flex items-center gap-1.5 text-[.6875rem] text-[#b9b6b1]">
          <span className={`size-1.5 rounded-full ${stage.live ? "animate-pulse bg-[#ffb03f]" : stage.end ? "bg-[#83b695]" : "bg-white/20"}`} />
          {stage.label}
        </div>
        <p className={`mt-1 font-mono text-xs tabular-nums ${stage.live ? "text-[#ffb03f]" : "text-[#f5f0e7]"}`}>
          {elapsed(stage.start, stage.end, stage.live, now)}
        </p>
      </div>)}
    </div>
  </div>;
}

function stateLabel(command: Command): string {
  if (command.state === "queued") return Date.parse(command.expiresAt) <= Date.now() ? "Expirado; aguardando revisão" : "Na fila";
  if (command.state === "claimed") return "Recebido pelo agente";
  if (command.state === "started") return "Processo sintético iniciado";
  if (command.state === "rejected") return "Recusado antes de iniciar";
  if (command.state === "unknown") return "Incerto; revisão manual";
  if (command.outcome === "synthetic_exit_0") return "Teste sintético finalizado";
  if (command.outcome === "synthetic_nonzero") return "Teste sintético falhou";
  return "Finalizado; resultado não confirmado";
}

export function ManualRun() {
  const [overview, setOverview] = useState<OverviewView | null>(null);
  const [selectedTenantId, setTenantId] = usePipelineTenant();
  const tenantId = overview?.tenants.some((item) => item.id === selectedTenantId) ? selectedTenantId : overview?.tenants[0]?.id ?? "";
  const isDraftOnly = overview?.tenants.find((item) => item.id === tenantId)?.monitoringEnabled === false;
  const [storedQueue, setQueue] = useState<Queue | null>(null);
  const queue = storedQueue?.tenantId === tenantId ? storedQueue : null;
  const [mode, setMode] = useState<Mode>("validate");
  const [job, setJob] = useState("");
  const [rows, setRows] = useState("100");
  const [loading, setLoading] = useState(true);
  const [queueLoading, setQueueLoading] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reload, setReload] = useState(0);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [clockNow, setClockNow] = useState(() => Date.now());

  useEffect(() => {
    const controller = new AbortController();
    async function loadTenants() {
      try {
        const response = await fetch("/api/pipelines/overview", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Não foi possível carregar os clientes.");
        const result: OverviewView = await response.json();
        if (!Array.isArray(result.tenants)) throw new Error("Resposta inválida dos clientes.");
        setOverview(result);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Falha ao carregar clientes.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadTenants();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!tenantId) return;
    if (isDraftOnly) { setQueue(null); setDisabled(true); setError(null); setQueueLoading(false); return; }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      controller.abort();
      setQueue(null);
      setError("A consulta da fila demorou demais. Tentaremos novamente.");
      setQueueLoading(false);
    }, 15_000);
    async function loadQueue() {
      setQueueLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/pipelines/commands?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        const result: Omit<Queue, "tenantId"> & { error?: string } = await response.json();
        if (!response.ok) {
          if (response.status === 503 || response.status === 403) setDisabled(true);
          throw new Error(result.error ?? `Fila indisponível (HTTP ${response.status}).`);
        }
        if (result.mode !== "synthetic" || !Array.isArray(result.commands) || !Array.isArray(result.allowedJobs)) throw new Error("Resposta inválida da fila.");
        setDisabled(false);
        setQueue({ ...result, tenantId });
        setJob((current) => result.allowedJobs.includes(current) ? current : result.allowedJobs[0] ?? "");
      } catch (cause) {
        if (!controller.signal.aborted) { setQueue(null); setError(cause instanceof Error ? cause.message : "Falha ao consultar fila."); }
      } finally {
        window.clearTimeout(timeout);
        if (!controller.signal.aborted) setQueueLoading(false);
      }
    }
    void loadQueue();
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [tenantId, isDraftOnly, reload]);

  const activeCommand = queue?.commands.find((item) => item.id === queue.activeCommandId);
  const hasBlocking = Boolean(queue?.activeCommandId);
  const hasActive = Boolean(activeCommand && activeStates.has(activeCommand.state));
  useEffect(() => {
    if (!hasActive) return;
    const tick = () => { if (!document.hidden) setClockNow(Date.now()); };
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [hasActive]);
  useEffect(() => {
    if (!tenantId || disabled || !hasActive || queueLoading) return;
    let timer: number | null = null;
    const start = () => {
      timer = window.setInterval(() => setReload((value) => value + 1), 8000);
    };
    const onVisibilityChange = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      if (!document.hidden) {
        setReload((value) => value + 1);
        start();
      }
    };
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      if (timer !== null) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [tenantId, disabled, hasActive, queueLoading]);

  const selected = modes.find((item) => item.id === mode)!;
  const parsedRows = Number(rows);
  const validRows = Number.isSafeInteger(parsedRows) && parsedRows >= 1 && parsedRows <= 100_000;
  const canSubmit = Boolean(queue && !disabled && !loading && !queueLoading && !submitting && !hasBlocking
    && (!selected.needsJob || queue.allowedJobs.includes(job)) && (!selected.needsRows || validRows));

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setConfirm(false);
    setError(null);
    const key = pendingKey ?? crypto.randomUUID();
    setPendingKey(key);
    try {
      const response = await fetch("/api/pipelines/commands", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ tenantId, mode, job: selected.needsJob ? job : null, rows: selected.needsRows ? parsedRows : null }),
      });
      const result: { command?: Command; error?: string } = await response.json();
      if (!response.ok || !result.command) throw new Error(result.error ?? `Não foi possível criar comando (HTTP ${response.status}).`);
      setPendingKey(null);
      setReload((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao enviar comando. Atualize a fila antes de tentar novamente.");
    } finally {
      setSubmitting(false);
    }
  };

  return <main className="brand-page min-h-[calc(100vh-4rem)] px-4 pb-8 pt-4 md:px-7 md:pt-5">
    <div className="max-w-6xl space-y-4">
      <header className="border-b border-white/10 pb-4"><p className="brand-admin-section-kicker">OPERAÇÃO / PIPELINES</p><h1 className="mt-1 text-xl font-semibold">Leituras manuais</h1><p className="mt-1 text-xs text-[#b9b6b1]">Selecione um job ou flow para testar a conexão e acompanhar uma amostra limitada, sem inserir no banco.</p></header>
      {tenantId && <PipelineLocalExtract key={tenantId} tenantId={tenantId} />}
      {tenantId && tenantId !== "DEMO_ISOLADA" && <PipelinesSheetsPreview key={`sheets:${tenantId}`} tenantId={tenantId} />}
      {process.env.NODE_ENV === "development" && <details className="rounded-xl border border-white/10 bg-[#202126] p-4"><summary className="cursor-pointer text-xs font-semibold text-[#92918f]">Diagnóstico da fila sintética</summary><p className="mt-2 text-xs text-[#92918f]">Processo fictício para testar a fila. Não consulta a API nem representa uma carga ETL.</p><button type="button" onClick={() => setReload((value) => value + 1)} disabled={!tenantId || queueLoading} className="mt-2 inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs disabled:opacity-40"><RefreshCcw className={"size-4 " + (queueLoading ? "animate-spin" : "")} />Atualizar fila sintética</button><div className="mt-3 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(22rem,.8fr)]">
        <section className="brand-admin-panel space-y-4 p-4" aria-label="Novo comando">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Novo teste</h2><span className="rounded-full border border-[#ffb03f]/35 bg-[#ffb03f]/10 px-2.5 py-1 text-xs text-[#ffb03f]">Somente sintético</span></div>
          <label className="block text-xs text-[#b9b6b1]">Cliente<select value={tenantId} onChange={(event) => { setTenantId(event.target.value); setQueue(null); setPendingKey(null); }} disabled={loading} className="mt-1.5 w-full rounded-lg border border-white/15 bg-[#1c1d21] px-3 py-2 text-sm text-[#f5f0e7]">{overview?.tenants.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="block text-xs text-[#b9b6b1]">Modo<select value={mode} onChange={(event) => { setMode(event.target.value as Mode); setPendingKey(null); }} className="mt-1.5 w-full rounded-lg border border-white/15 bg-[#1c1d21] px-3 py-2 text-sm text-[#f5f0e7]">{modes.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
          {selected.needsJob && <label className="block text-xs text-[#b9b6b1]">Job permitido<select value={job} onChange={(event) => { setJob(event.target.value); setPendingKey(null); }} className="mt-1.5 w-full rounded-lg border border-white/15 bg-[#1c1d21] px-3 py-2 text-sm text-[#f5f0e7]">{queue?.allowedJobs.map((item) => <option key={item} value={item}>{item}</option>)}</select>{queue && queue.allowedJobs.length === 0 && <span className="mt-1 block text-[#ff9186]">Nenhum job autorizado para este cliente.</span>}</label>}
          {selected.needsRows && <label className="block text-xs text-[#b9b6b1]">Limite de linhas<input type="number" min={1} max={100000} step={1} value={rows} onChange={(event) => { setRows(event.target.value); setPendingKey(null); }} className="mt-1.5 w-full rounded-lg border border-white/15 bg-[#1c1d21] px-3 py-2 text-sm text-[#f5f0e7]" />{!validRows && <span className="mt-1 block text-[#ff9186]">Informe entre 1 e 100.000 linhas.</span>}</label>}
          <div className="rounded-lg border border-white/10 bg-[#1b1c20] p-3 text-xs leading-relaxed"><p className="font-semibold text-[#ffb03f]">Impacto em execução real</p><p className="mt-1 text-[#d2cec7]">{selected.impact}</p><p className="mt-2 text-[#b9b6b1]">Nesta tela, o agente só executa processo falso marcado. Código de saída zero confirma apenas esse teste, nunca uma carga ETL.</p></div>
          {disabled && <p role="status" className="rounded-lg border border-[#ffb03f]/30 bg-[#ffb03f]/[.06] p-3 text-xs text-[#f5d69e]">Comandos não habilitados para este cliente ou ambiente. Nenhum envio está disponível.</p>}
          {error && <p role="alert" className="rounded-lg border border-[#ff9186]/30 bg-[#382321] p-3 text-xs text-[#ffd0ca]">{error}</p>}
          <button type="button" onClick={() => setConfirm(true)} disabled={!canSubmit} className="inline-flex items-center gap-2 rounded-lg bg-[#ffb03f] px-4 py-2.5 text-sm font-semibold text-[#242326] disabled:opacity-40"><Play className="size-4" />Solicitar teste controlado</button>
          {hasBlocking && <p className="text-xs text-[#ffb03f]">Há um comando pendente ou incerto. Aguarde o encerramento ou revisão antes de criar outro.</p>}
        </section>
        <section className="brand-admin-panel min-w-0 p-4" aria-label="Fila de comandos"><div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Fila recente</h2><span className="text-xs text-[#b9b6b1]">Até 20 comandos</span></div>{loading || queueLoading ? <div role="status" className="brand-skeleton h-24 rounded-lg" /> : queue?.commands.length ? <div className="max-h-[min(70vh,42rem)] space-y-2 overflow-y-auto pr-1">{queue.commands.map((item) => <article key={item.id} className="rounded-lg border border-white/10 bg-[#1b1c20] p-3"><div className="flex items-start justify-between gap-2"><span className="text-xs font-semibold text-[#f5f0e7]">{modes.find((modeItem) => modeItem.id === item.mode)?.label ?? item.mode}</span><span className="text-[.6875rem] text-[#ffb03f]">{stateLabel(item)}</span></div><p className="mt-1 truncate text-[.6875rem] text-[#92918f]" title={item.id}>{item.id}</p><div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[.6875rem] text-[#b9b6b1]"><span>{formatDate(item.createdAt)}</span>{item.job && <span>Job: {item.job}</span>}{item.rows && <span>{item.rows} linhas</span>}</div>{activeStates.has(item.state) && <p className="mt-2 flex items-center gap-1 text-[.6875rem] text-[#f5d69e]"><Clock3 className="size-3" />Expira {formatDate(item.expiresAt)}</p>}{item.state === "unknown" && <p className="mt-2 text-[.6875rem] text-[#ff9186]">Resultado incerto; verifique o ledger local antes de agir.</p>}{item.state === "rejected" && <p className="mt-2 text-[.6875rem] text-[#ff9186]">O gate recusou antes de iniciar o processo.</p>}<CommandTimeline command={item} now={clockNow} /></article>)}</div> : <p className="text-sm text-[#b9b6b1]">{disabled ? "Fila indisponível." : "Nenhum comando registrado para este cliente."}</p>}</section>
      </div></details>}
    </div>
    <Dialog open={confirm} onOpenChange={setConfirm}><DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]"><DialogTitle>Confirmar teste controlado</DialogTitle><DialogDescription className="text-sm text-[#b9b6b1]">Enviar {selected.label.toLowerCase()} para {overview?.tenants.find((item) => item.id === tenantId)?.name ?? tenantId}? O agente autorizado só poderá executar um processo sintético. A solicitação expira em 10 minutos.</DialogDescription><div className="flex items-start gap-2 rounded-lg border border-[#ffb03f]/30 bg-[#ffb03f]/10 p-3 text-xs text-[#f5d69e]"><AlertTriangle className="size-4 shrink-0" />Este teste não comprova sucesso de extração, STG, DW nem Power BI.</div><div className="flex justify-end gap-2"><button type="button" onClick={() => setConfirm(false)} className="rounded-lg border border-white/15 px-3 py-2 text-xs">Cancelar</button><button type="button" onClick={() => void submit()} disabled={!canSubmit} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] disabled:opacity-40">Enviar teste</button></div></DialogContent></Dialog>
  </main>;
}
