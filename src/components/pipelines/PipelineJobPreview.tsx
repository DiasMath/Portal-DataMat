"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Clock3, Play, RefreshCcw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { ParentCoverage } from "@/lib/pipelines/local-api-preview";
import { PipelineParentCoverage } from "./PipelineParentCoverage";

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
const rowOptions = [1, 5, 10, 20];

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

function QueuedJobPreview({ tenantId, jobName }: { tenantId: string; jobName: string }) {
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
    <label className="block text-[#b9b6b1]">Limite de linhas<select value={rows} onChange={(event) => setRows(Number(event.target.value))} disabled={!realEnabled || submitting || pendingKey !== null} className="mt-1 block w-full rounded-lg border border-white/15 bg-[#17181c] px-2.5 py-2 text-[#f5f0e7] disabled:opacity-50">{rowOptions.map((value) => <option key={value} value={value}>{value} {value === 1 ? "linha" : "linhas"}</option>)}</select></label>
    <button type="button" onClick={() => setConfirm(true)} disabled={!canPreview} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#ffb03f] px-3 py-2 font-semibold text-[#242326] hover:bg-[#ffc16a] disabled:cursor-not-allowed disabled:opacity-40"><Play className="size-3.5" />{submitting ? "Enviando..." : "Iniciar prévia deste job"}</button>
    {disabledReason && <p role="status" className="text-[#b9b6b1]">{disabledReason}</p>}
    {issue && <p role="alert" className="text-[#ffb3aa]">{issue}</p>}
    {command && <div role="status" className="space-y-1 rounded-lg border border-white/10 bg-[#24252a] p-3"><p className="font-semibold text-[#f5f0e7]">{commandState(command)}</p><p className="flex items-center gap-1.5 text-[#b9b6b1]"><Clock3 className="size-3.5" />Tempo desde o envio: <span className="font-mono tabular-nums text-[#f5f0e7]">{elapsed(command, now)}</span></p><p className="text-[#92918f]">{command.job} · {command.rows ?? "—"} linhas</p><p className="text-[#92918f]">O estado da fila não confirma a quantidade extraída. Consulte o log da execução.</p></div>}
    <Link href={`/pipelines/manual?tenantId=${encodeURIComponent(tenantId)}`} className="inline-block text-[#ffb03f] hover:underline">Abrir fila de comandos</Link>
    <Dialog open={confirm} onOpenChange={setConfirm}><DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]"><DialogTitle>Iniciar prévia manual?</DialogTitle><DialogDescription className="text-sm text-[#b9b6b1]">Extrair até {rows} linhas do job “{jobName}” para o cliente {tenantId}? Esta ação pode acessar a origem de dados e gravar log operacional, mas não insere dados de negócio.</DialogDescription><div className="flex justify-end gap-2"><button type="button" onClick={() => setConfirm(false)} className="rounded-lg border border-white/15 px-3 py-2 text-xs">Cancelar</button><button type="button" onClick={() => void submit()} disabled={!canPreview} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] disabled:opacity-40">Confirmar prévia</button></div></DialogContent></Dialog>
  </section>;
}

export function PipelineJobPreview({ tenantId, jobName }: { tenantId: string; jobName: string }) {
  const [local, setLocal] = useState<{ tenantId: string; enabled: boolean; allowedJobs: string[] } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/pipelines/local-preview?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() : null)
      .then((value) => { if (!controller.signal.aborted) setLocal({ tenantId, enabled: value?.enabled === true, allowedJobs: Array.isArray(value?.allowedJobs) ? value.allowedJobs : [] }); })
      .catch(() => { if (!controller.signal.aborted) setLocal({ tenantId, enabled: false, allowedJobs: [] }); });
    return () => controller.abort();
  }, [tenantId]);
  if (local?.tenantId !== tenantId) return <p role="status" className="border-t border-white/10 pt-3 text-xs text-[#b9b6b1]">Verificando modo de prévia...</p>;
  if (local?.enabled) return <LocalApiPreview tenantId={tenantId} jobName={jobName} allowedJobs={local.allowedJobs} />;
  return <QueuedJobPreview tenantId={tenantId} jobName={jobName} />;
}

type LocalResult = {
  status: "ok";
  mode: "probe" | "preview";
  jobName: string;
  sourceType: "api";
  columns: Array<{ name: string; dtype: string }>;
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated: boolean;
  timingsMs?: { total?: number; extraction?: number; mapping?: number };
  sourcePrevalidation?: { state: "observed" | "unverified"; sourceFields: string[]; missingSource: string[]; nullableTargets: string[] };
  coverage?: ParentCoverage;
};

function displayCell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

const localPreviewIssues: Record<string, string> = {
  AUTH_EXPIRED: "O token OAuth local venceu. Confira se esta autorização é independente da produção antes de renová-la.",
  AUTH_REFRESH_PENDING: "A renovação OAuth está em andamento no agente local. Aguarde e tente novamente; fechar esta tela não interrompe a gravação do token.",
  AUTH_REFRESH_READY: "O token OAuth foi renovado. Clique novamente para consultar a amostra.",
  AUTH_REAUTH_REQUIRED: "A renovação local foi bloqueada. Confira a autorização OAuth e seu possível uso em produção antes de reautorizar.",
  AUTH_REFRESH_FAILED: "A renovação OAuth local não foi confirmada. Confira o agente e a conexão antes de repetir.",
  AUTH_UNAVAILABLE: "A credencial local desta API não está disponível.",
  AUTH_UNSUPPORTED: "Este tipo de autenticação ainda não é compatível com a prévia local.",
  BUDGET_EXCEEDED: "A prévia atingiu o limite de tempo ou de requisições. Tente menos linhas.",
  CONFIG_UNAVAILABLE: "A configuração local deste job não foi encontrada.",
  CONFIG_UNSUPPORTED: "A configuração deste job usa uma opção ainda não compatível com a prévia.",
  JOB_UNAVAILABLE: "O job não foi encontrado na configuração local.",
  MAPPING_UNAVAILABLE: "O mapping do job não foi encontrado ou não pode ser lido.",
  PARENT_JOB_UNSUPPORTED: "Esta configuração de job com pais ainda não é compatível com a prévia isolada.",
  REDIRECT_DENIED: "A API redirecionou a chamada para outro endereço; a prévia bloqueou o redirecionamento.",
  RESPONSE_TOO_LARGE: "A resposta da API ultrapassou o limite seguro da prévia.",
  UPSTREAM_ERROR: "A API não respondeu corretamente. Confira a conexão, o token e o estado do serviço.",
  UPSTREAM_UNAUTHORIZED: "A API recusou a autenticação (401). Confira o token local.",
  UPSTREAM_FORBIDDEN: "A API negou acesso (403). Confira permissões e restrições de IP.",
  UPSTREAM_NOT_FOUND: "Endpoint não encontrado (404). Confira o caminho do job.",
  UPSTREAM_RATE_LIMITED: "A API limitou as requisições (429). Aguarde antes de repetir.",
  UPSTREAM_UNAVAILABLE: "O serviço da API está indisponível (5xx). Tente novamente depois.",
  UPSTREAM_BAD_REQUEST: "A API rejeitou os parâmetros (4xx). Confira a configuração do job.",
  UPSTREAM_UNREACHABLE: "Não foi possível conectar à API. Confira rede, DNS e serviço.",
};

function LocalApiPreview({ tenantId, jobName, allowedJobs }: { tenantId: string; jobName: string; allowedJobs: string[] }) {
  const [selectedJob, setSelectedJob] = useState(allowedJobs.includes(jobName) ? jobName : "");
  const [rows, setRows] = useState(5);
  const [busy, setBusy] = useState<"probe" | "preview" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const [result, setResult] = useState<LocalResult | null>(null);
  const encodingColumns = result?.mode === "preview" ? result.columns.filter((column) => result.rows.some((row) => typeof row[column.name] === "string" && (row[column.name] as string).includes("\uFFFD"))).map((column) => column.name) : [];

  async function runLocal(mode: "probe" | "preview") {
    if (!selectedJob || busy) return;
    setBusy(mode); setIssue(null); setResult(null); setConfirm(false);
    try {
      const response = await fetch("/api/pipelines/local-preview", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ tenantId, jobName: selectedJob, mode, rows }),
      });
      const payload: LocalResult & { error?: string; errorCode?: string } = await response.json();
      if (!response.ok || payload.status !== "ok") throw new Error((payload.errorCode && localPreviewIssues[payload.errorCode]) || payload.error || `Prévia indisponível (HTTP ${response.status}).`);
      setResult(payload);
    } catch (cause) { setIssue(cause instanceof Error ? cause.message : "Falha ao testar a API."); }
    finally { setBusy(null); }
  }

  return <section className="space-y-3 border-t border-white/10 pt-3 text-xs" aria-label={`Teste local de API de ${jobName}`}>
    <div><h3 className="font-semibold text-[#f5f0e7]">Teste local da API</h3><p className="mt-1 text-[#b9b6b1]">Usa o job e mapping atuais do `_PY`; não insere na STG nem publica o rascunho do canvas.</p></div>
    <label className="block text-[#b9b6b1]">Job autorizado<select value={selectedJob} onChange={(event) => { setSelectedJob(event.target.value); setResult(null); setIssue(null); }} disabled={!!busy} className="mt-1 block w-full rounded-lg border border-white/15 bg-[#17181c] px-2.5 py-2 text-[#f5f0e7] disabled:opacity-50"><option value="">Selecione o job local...</option>{allowedJobs.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
    {!allowedJobs.includes(jobName) && <p className="rounded-lg border border-[#ffb03f]/25 bg-[#ffb03f]/[.05] p-2 text-[#e2c79c]">O nome deste nó não está vinculado a um job autorizado. Escolha explicitamente o job local a testar.</p>}
    <label className="block text-[#b9b6b1]">Linhas da amostra<select value={rows} onChange={(event) => { setRows(Number(event.target.value)); setResult(null); }} disabled={!!busy} className="mt-1 block w-full rounded-lg border border-white/15 bg-[#17181c] px-2.5 py-2 text-[#f5f0e7] disabled:opacity-50">{rowOptions.map((count) => <option key={count} value={count}>{count} {count === 1 ? "linha" : "linhas"}</option>)}</select></label>
    <div className="flex flex-wrap gap-2"><button type="button" onClick={() => void runLocal("probe")} disabled={!selectedJob || !!busy} className="rounded-lg border border-[#ffb03f]/40 px-3 py-2 font-semibold text-[#ffb03f] disabled:opacity-40">{busy === "probe" ? "Testando..." : "Testar conexão"}</button><button type="button" onClick={() => setConfirm(true)} disabled={!selectedJob || !!busy} className="rounded-lg bg-[#ffb03f] px-3 py-2 font-semibold text-[#242326] disabled:opacity-40">{busy === "preview" ? "Montando..." : "Ver DataFrame"}</button></div>
    {issue && <p role="alert" className="rounded-lg border border-[#ff9186]/30 bg-[#ff9186]/[.05] p-2 text-[#ffb3aa]">{issue}</p>}
    {result && <div role="status" className="space-y-2 rounded-lg border border-white/10 bg-[#24252a] p-3"><p className="font-semibold text-[#f5f0e7]">{result.mode === "probe" ? "Conexão com a API respondeu" : result.rowCount === 0 ? "Amostra vazia após o mapping" : "DataFrame criado após o mapping"}</p><p className="text-[#b9b6b1]">{result.rowCount} {result.rowCount === 1 ? "linha" : "linhas"} na amostra · {result.columns.length} colunas{result.timingsMs?.total != null ? ` · ${(result.timingsMs.total / 1000).toFixed(2)} s` : ""}</p>{result.coverage ? <PipelineParentCoverage coverage={result.coverage} /> : result.truncated && <p className="text-[#e2c79c]">Limite da amostra atingido; podem existir mais registros na API.</p>}{encodingColumns.length > 0 && <p className="text-[#ffcb7f]">Possível problema de codificação: a amostra contém “�” em {encodingColumns.join(", ")}. Confira a origem e o mapping; nenhum valor foi corrigido automaticamente.</p>}{result.sourcePrevalidation?.missingSource.length ? <p className="text-[#ffcb7f]">Campos não observados nesta amostra: {result.sourcePrevalidation.missingSource.join(", ")}. Eles podem existir em outros registros.</p> : null}{result.sourcePrevalidation?.nullableTargets.length ? <p className="text-[#b9b6b1]">Colunas que podem ficar vazias: {result.sourcePrevalidation.nullableTargets.join(", ")}</p> : null}{result.mode === "preview" && result.columns.length > 0 && <div className="max-h-80 max-w-full overflow-auto rounded-lg border border-white/10"><table className="min-w-max text-left"><thead className="sticky top-0 bg-[#191a1e]"><tr>{result.columns.map((column) => <th key={column.name} scope="col" title={column.dtype} className="max-w-48 border-b border-white/10 px-3 py-2 font-semibold text-[#f5f0e7]">{column.name}</th>)}</tr></thead><tbody>{result.rows.map((row, index) => <tr key={index} className="border-b border-white/[.06]">{result.columns.map((column) => <td key={column.name} title={displayCell(row[column.name])} className="max-w-48 truncate px-3 py-2 text-[#d2cec7]">{displayCell(row[column.name])}</td>)}</tr>)}</tbody></table></div>}</div>}
    <Dialog open={confirm} onOpenChange={setConfirm}><DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]"><DialogTitle>Montar DataFrame de prévia?</DialogTitle><DialogDescription className="text-sm text-[#b9b6b1]">Consultar até {rows} {rows === 1 ? "linha" : "linhas"} do job “{selectedJob}” na API e aplicar o mapping atual? A consulta usa o token OAuth local; se estiver vencido, a prévia será interrompida. A renovação automática local está desligada por padrão. Não enviará linhas à STG. Esta prévia pode fazer até 25 GETs; jobs com pais consultam também os filhos.</DialogDescription><div className="flex justify-end gap-2"><button type="button" onClick={() => setConfirm(false)} className="rounded-lg border border-white/15 px-3 py-2 text-xs">Cancelar</button><button type="button" onClick={() => void runLocal("preview")} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326]">Confirmar</button></div></DialogContent></Dialog>
  </section>;
}
