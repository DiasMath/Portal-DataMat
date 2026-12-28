"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PipelineJobPreview } from "./PipelineJobPreview";
import { PipelineParentCoverage } from "./PipelineParentCoverage";
import type { ParentCoverage } from "@/lib/pipelines/local-api-preview";
import { summarizeLocalExtractProgress as runProgress } from "@/lib/pipelines/local-extract-progress";

type Target = { type: "job"; jobName: string } | { type: "flow"; flowId: string };
type Event = { seq: number; at: string; type: string; jobName?: string; rowCount?: number; requestsUsed?: number; timingsMs?: Record<string, number>; sourcePrevalidation?: { state: "observed" | "unverified"; sourceFields: string[]; missingSource: string[]; nullableTargets: string[] }; coverage?: ParentCoverage; errorCode?: string };
type Run = { id: string; tenantId: string; target: Target; operation: "preflight" | "run"; rows: number; state: string; createdAt: string; finishedAt: string | null; plannedJobs: string[]; skippedSteps: string[]; events: Event[] };
type Capability = { tenantId: string; enabled: boolean; allowedJobs: string[] };
type Flow = { id: string; name: string };
type FlowPlan = { tenantId: string; flowId: string; jobs: string[]; skippedSteps: string[]; loading: boolean; issue: string | null };
const active = new Set(["running", "queued", "cancelling"]);
const runIdPattern = /^[A-Za-z0-9_-]{1,64}$/;
const localRunKey = (tenantId: string) => `pipeline-local-extract:last:${tenantId}`;
type StoredRun = Pick<Run, "id" | "tenantId" | "target" | "operation">;

function isStoredRun(value: unknown, tenantId: string): value is StoredRun {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const saved = value as Partial<StoredRun>;
  return saved.tenantId === tenantId && typeof saved.id === "string" && runIdPattern.test(saved.id)
    && (saved.operation === "run" || saved.operation === "preflight") && !!saved.target
    && (saved.target.type === "job" && typeof saved.target.jobName === "string"
      || saved.target.type === "flow" && typeof saved.target.flowId === "string" && runIdPattern.test(saved.target.flowId));
}

function sameTarget(left: Target, right: Target): boolean {
  return left.type === right.type && (left.type === "job"
    ? right.type === "job" && left.jobName === right.jobName
    : right.type === "flow" && left.flowId === right.flowId);
}

function matchesRun(value: unknown, expected: Pick<Run, "id" | "tenantId" | "target" | "operation">): value is Run {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const run = value as Partial<Run>;
  return run.id === expected.id && run.tenantId === expected.tenantId
    && !!run.target && sameTarget(run.target, expected.target)
    && run.operation === expected.operation && typeof run.createdAt === "string"
    && (run.finishedAt === null || typeof run.finishedAt === "string")
    && typeof run.state === "string" && Array.isArray(run.events) && Array.isArray(run.skippedSteps);
}

function forgetRun(tenantId: string): void {
  try { window.sessionStorage.removeItem(localRunKey(tenantId)); } catch { /* A sessão pode bloquear armazenamento. */ }
}

function errorMessage(code: string | undefined): string {
  if (!code) return "Erro sem detalhe público. Confira o log local.";
  const hints: Record<string, string> = {
    UPSTREAM_ERROR: "A API não respondeu corretamente.", AUTH_EXPIRED: "O token OAuth local venceu. Confira se esta autorização é independente da produção antes de renová-la.",
    AUTH_REFRESH_PENDING: "Renovação OAuth em andamento no agente local. Aguarde antes de repetir a leitura.",
    AUTH_REFRESH_READY: "Token OAuth renovado. Execute a leitura novamente.",
    AUTH_REAUTH_REQUIRED: "Renovação local bloqueada. Verifique se a autorização também é usada em produção antes de reautorizar.",
    AUTH_REFRESH_FAILED: "A renovação OAuth local falhou. Confira o agente antes de repetir.",
    UPSTREAM_UNAUTHORIZED: "A API recusou a autenticação (401). Confira o token local.",
    UPSTREAM_FORBIDDEN: "A API negou acesso a este endpoint (403). Confira permissões e restrições de IP.",
    UPSTREAM_NOT_FOUND: "Endpoint não encontrado na API (404). Confira o caminho configurado.",
    UPSTREAM_RATE_LIMITED: "A API limitou as requisições (429). Aguarde antes de repetir.",
    UPSTREAM_UNAVAILABLE: "O serviço da API está indisponível (5xx). Tente novamente depois.",
    UPSTREAM_BAD_REQUEST: "A API rejeitou os parâmetros desta requisição (4xx). Confira o job.",
    UPSTREAM_UNREACHABLE: "Não foi possível conectar à API. Confira rede, DNS e serviço.",
    PREVIEW_UNAVAILABLE: "A extração ou transformação local falhou. Confira o job e mapping no agente.",
    AUTH_UNAVAILABLE: "Credencial local indisponível.", JOB_UNAVAILABLE: "Job não encontrado no agente local.",
    CONFIG_UNSUPPORTED: "Configuração ainda não compatível com esta leitura.", BUDGET_EXCEEDED: "Limite de tempo ou GETs da amostra atingido; outros jobs podem não ter sido consultados.",
  };
  return hints[code] ?? `Falha informada pelo agente: ${code}`;
}

function eventLabel(event: Event): string {
  if (event.type === "started") return "Agente iniciou a leitura";
  if (event.type === "job_started") return `${event.jobName ?? "Job"}: iniciou`;
  if (event.type === "job_finished") return `${event.jobName ?? "Job"}: terminou${Number.isSafeInteger(event.rowCount) ? ` · ${event.rowCount} linhas no DataFrame` : ""}${Number.isSafeInteger(event.requestsUsed) ? ` · ${event.requestsUsed} GETs usados` : ""}`;
  if (event.type === "job_failed") return `${event.jobName ?? "Job"}: ${errorMessage(event.errorCode)}`;
  if (event.type === "finished") return event.errorCode === "BUDGET_EXCEEDED"
    ? "Orçamento global de 75 GETs atingido; jobs restantes não foram iniciados."
    : "Leitura encerrada pelo agente";
  if (event.type === "cancelled") return "Cancelamento confirmado";
  if (event.type === "unknown") return "Resultado incerto; verifique o agente local";
  return `Evento recebido: ${event.type}`;
}

function elapsed(start: string, end: string | null, now: number): string {
  const from = Date.parse(start), to = end ? Date.parse(end) : now;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return "—";
  const seconds = Math.floor((to - from) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function PipelineLocalExtract({ tenantId }: { tenantId: string }) {
  const [capability, setCapability] = useState<Capability | null>(null);
  const [flows, setFlows] = useState<Flow[]>([]);
  const [flowPlan, setFlowPlan] = useState<FlowPlan | null>(null);
  const [kind, setKind] = useState<"job" | "flow">("job");
  const [selection, setSelection] = useState("");
  const [rows, setRows] = useState(5);
  const [storedRun, setRun] = useState<Run | null>(null);
  const run = storedRun?.tenantId === tenantId ? storedRun : null;
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const [pollIssue, setPollIssue] = useState<string | null>(null);
  const [recovering, setRecovering] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const [probeConfirm, setProbeConfirm] = useState(false);
  const [clock, setClock] = useState(() => Date.now());

  useEffect(() => {
    setRun(null); setIssue(null); setPollIssue(null); setRecovering(true);
  }, [tenantId]);

  useEffect(() => {
    if (!tenantId) return;
    const controller = new AbortController();
    async function load() {
      try {
        const [capabilityResponse, flowsResponse] = await Promise.all([
          fetch(`/api/pipelines/local-extract?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal }),
          fetch(`/api/pipelines/flows?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal }),
        ]);
        const cap: Partial<Capability> = await capabilityResponse.json().catch(() => ({}));
        const flowPayload: { flows?: Flow[] } = await flowsResponse.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        setCapability({ tenantId, enabled: capabilityResponse.ok && cap.enabled === true, allowedJobs: Array.isArray(cap.allowedJobs) ? cap.allowedJobs : [] });
        setFlows(flowsResponse.ok && Array.isArray(flowPayload.flows) ? flowPayload.flows : []);
      } catch { if (!controller.signal.aborted) setCapability({ tenantId, enabled: false, allowedJobs: [] }); }
    }
    void load();
    return () => controller.abort();
  }, [tenantId]);

  useEffect(() => {
    const requestedFlowId = new URLSearchParams(window.location.search).get("flowId");
    if (requestedFlowId && flows.some((flow) => flow.id === requestedFlowId)) { setKind("flow"); setSelection(requestedFlowId); }
  }, [flows]);

  const enabled = capability?.tenantId === tenantId && capability.enabled;
  const choices = kind === "job" ? capability?.allowedJobs ?? [] : flows;
  const selected = kind === "job" ? (choices as string[]).includes(selection) : flows.some((flow) => flow.id === selection);
  const currentPlan = kind === "flow" && flowPlan?.tenantId === tenantId && flowPlan.flowId === selection ? flowPlan : null;
  const planReady = kind === "job" || Boolean(currentPlan && !currentPlan.loading && !currentPlan.issue && currentPlan.jobs.length);
  const target: Target = kind === "job" ? { type: "job", jobName: selection } : { type: "flow", flowId: selection };
  const isRunning = Boolean(run?.tenantId === tenantId && active.has(run.state));
  const canRun = Boolean(enabled && selected && planReady && !busy && !recovering && !pollIssue && !isRunning);
  const runId = run?.tenantId === tenantId ? run.id : undefined;
  const runState = run?.tenantId === tenantId ? run.state : undefined;
  const completedGetEvents = run?.tenantId === tenantId ? run.events.filter((event) => event.type === "job_finished" && Number.isSafeInteger(event.requestsUsed)) : [];
  const completedGets = completedGetEvents.reduce((total, event) => total + (event.requestsUsed ?? 0), 0);

  useEffect(() => {
    if (!enabled) return;
    let saved: unknown = null;
    try {
      const raw = window.sessionStorage.getItem(localRunKey(tenantId));
      if (raw) saved = JSON.parse(raw);
    } catch { forgetRun(tenantId); }
    if (!saved) { setRecovering(false); return; }
    if (!isStoredRun(saved, tenantId)) { forgetRun(tenantId); setRecovering(false); return; }
    const expected = saved;
    const controller = new AbortController();
    async function recover() {
      try {
        const response = await fetch(`/api/pipelines/local-extract/${encodeURIComponent(expected.id)}?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) });
        if (response.status === 404) { if (!controller.signal.aborted) { forgetRun(tenantId); setPollIssue("O último diário não foi encontrado no agente local."); } return; }
        if (!response.ok) throw new Error("O último diário não pôde ser recuperado. Atualize a página para tentar novamente.");
        const payload: { run?: unknown } = await response.json();
        if (!matchesRun(payload.run, expected)) { if (!controller.signal.aborted) { forgetRun(tenantId); setPollIssue("O último diário apresentou dados inconsistentes e foi descartado."); } return; }
        if (!controller.signal.aborted) { setRun(payload.run); setClock(Date.now()); setPollIssue(null); }
      } catch {
        if (!controller.signal.aborted) setPollIssue("O último diário não pôde ser recuperado. Atualize a página para tentar novamente.");
      } finally { if (!controller.signal.aborted) setRecovering(false); }
    }
    void recover();
    return () => controller.abort();
  }, [enabled, tenantId]);

  useEffect(() => {
    if (!enabled || kind !== "flow" || !selection || !selected) return;
    const controller = new AbortController();
    setFlowPlan({ tenantId, flowId: selection, jobs: [], skippedSteps: [], loading: true, issue: null });
    async function loadPlan() {
      try {
        const response = await fetch(`/api/pipelines/local-extract?tenantId=${encodeURIComponent(tenantId)}&flowId=${encodeURIComponent(selection)}`, { cache: "no-store", signal: controller.signal });
        const payload: { jobs?: string[]; skippedSteps?: string[]; error?: string } = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || !Array.isArray(payload.jobs) || !Array.isArray(payload.skippedSteps)) throw new Error(payload.error ?? "Plano indisponível.");
        setFlowPlan({ tenantId, flowId: selection, jobs: payload.jobs, skippedSteps: payload.skippedSteps, loading: false, issue: null });
      } catch (cause) {
        if (!controller.signal.aborted) setFlowPlan({ tenantId, flowId: selection, jobs: [], skippedSteps: [], loading: false, issue: cause instanceof Error ? cause.message : "Plano indisponível." });
      }
    }
    void loadPlan();
    return () => controller.abort();
  }, [enabled, kind, selected, selection, tenantId]);

  useEffect(() => {
    if (!runId || !runState || !active.has(runState)) return;
    const expected = run;
    if (!expected || expected.tenantId !== tenantId) return;
    let pending = false;
    const controller = new AbortController();
    const timer = window.setInterval(() => { if (!document.hidden && !pollIssue) setClock(Date.now()); }, 1000);
    const poll = window.setInterval(async () => {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const response = await fetch(`/api/pipelines/local-extract/${encodeURIComponent(runId)}?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) });
        if (controller.signal.aborted) return;
        if (response.status === 404) {
          forgetRun(tenantId);
          setRun((current) => current?.id === runId ? null : current);
          setPollIssue("O diário não foi encontrado no agente local. O estado desta leitura não pôde ser confirmado.");
          return;
        }
        if (!response.ok) throw new Error("poll failed");
        const payload: { run?: unknown } = await response.json();
        if (!matchesRun(payload.run, expected)) throw new Error("invalid run");
        const confirmedRun = payload.run;
        setRun((current) => current?.id === runId ? confirmedRun : current);
        setPollIssue(null);
        setClock(Date.now());
      } catch {
        if (!controller.signal.aborted) setPollIssue("Não foi possível atualizar o diário. O tempo está pausado até confirmar o estado no agente local.");
      } finally { pending = false; }
    }, 2500);
    return () => { controller.abort(); window.clearInterval(timer); window.clearInterval(poll); };
  }, [run, runId, runState, tenantId, pollIssue]);

  async function start(operation: "preflight" | "run") {
    if (!enabled || !selected || !planReady || busy || recovering || pollIssue || isRunning || operation === "run" && !canRun) return;
    setBusy(true); setIssue(null); setPollIssue(null); setConfirm(false); setProbeConfirm(false);
    try {
      const response = await fetch("/api/pipelines/local-extract", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tenantId, target, operation, rows }) });
      const payload: { runId?: string; state?: string; error?: string } = await response.json();
      if (!response.ok || !payload.runId) throw new Error(payload.error ?? `Não foi possível iniciar (HTTP ${response.status}).`);
      if (operation === "run" && target.type === "flow") {
        try { window.sessionStorage.setItem(`pipeline-local-run:${tenantId}:${target.flowId}`, payload.runId); } catch { /* A leitura continua mesmo sem armazenamento de sessão. */ }
      }
      try { window.sessionStorage.setItem(localRunKey(tenantId), JSON.stringify({ id: payload.runId, tenantId, target, operation })); } catch { /* A leitura continua mesmo sem armazenamento de sessão. */ }
      setRun({ id: payload.runId, tenantId, target, operation, rows, state: payload.state ?? "running", createdAt: "", finishedAt: null, plannedJobs: kind === "flow" ? currentPlan?.jobs ?? [] : [selection], skippedSteps: kind === "flow" ? currentPlan?.skippedSteps ?? [] : [], events: [] });
    } catch (cause) { setIssue(cause instanceof Error ? cause.message : "Falha ao iniciar a leitura."); }
    finally { setBusy(false); }
  }

  async function cancel() {
    if (!run || run.tenantId !== tenantId || !isRunning || busy) return;
    setBusy(true); setIssue(null);
    try {
      const response = await fetch(`/api/pipelines/local-extract/${encodeURIComponent(run.id)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tenantId }) });
      const payload: { run?: Run; error?: string } = await response.json();
      if (!response.ok || !payload.run) throw new Error(payload.error ?? "Cancelamento não confirmado.");
      setRun(payload.run);
    } catch (cause) { setIssue(cause instanceof Error ? cause.message : "Falha ao solicitar cancelamento."); }
    finally { setBusy(false); }
  }

  return <section aria-label="Leitura local sem STG" className="brand-admin-panel space-y-4 p-4">
    <div><div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">Leitura local de job ou flow</h2><span className="rounded-full border border-[#8cd7ae]/30 px-2 py-0.5 text-[.6875rem] text-[#a7dbb9]">Sem STG/DW</span></div><p className="mt-1 text-xs text-[#b9b6b1]">Testa a conexão da API e lê até 20 linhas por job. Uma amostra pode usar até 25 GETs por job e, no flow, até 75 GETs no total. Ao atingir o limite, pode parar antes dos jobs restantes. Não executa ETL, STG/DW ou refresh Power BI.</p></div>
    {!enabled ? <p role="status" className="rounded-lg border border-white/10 p-3 text-xs text-[#b9b6b1]">{capability ? "Leitura local não habilitada para este cliente ou ambiente." : "Verificando disponibilidade da leitura local..."}</p> : <>
      <div className="grid gap-3 sm:grid-cols-[8rem_minmax(0,1fr)_8rem]"><label className="space-y-1 text-xs text-[#b9b6b1]">Alvo<select value={kind} onChange={(event) => { setKind(event.target.value as typeof kind); setSelection(""); }} className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] px-2 py-2 text-sm text-[#f5f0e7]"><option value="job">Job</option><option value="flow">Flow</option></select></label><label className="space-y-1 text-xs text-[#b9b6b1]">{kind === "job" ? "Job autorizado" : "Flow salvo"}<select value={selection} onChange={(event) => setSelection(event.target.value)} className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] px-2 py-2 text-sm text-[#f5f0e7]"><option value="">Selecione...</option>{kind === "job" ? (choices as string[]).map((name) => <option key={name} value={name}>{name}</option>) : flows.map((flow) => <option key={flow.id} value={flow.id}>{flow.name}</option>)}</select></label><label className="space-y-1 text-xs text-[#b9b6b1]">Linhas por job<select value={rows} onChange={(event) => setRows(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] px-2 py-2 text-sm text-[#f5f0e7]"><option value={5}>5</option><option value={10}>10</option><option value={20}>20</option></select></label></div>
      {kind === "flow" && !flows.length && <p className="text-xs text-[#ffcb7f]">Nenhum flow salvo disponível para este cliente.</p>}
      {kind === "flow" && selected && <div role="status" className="rounded-lg border border-white/10 bg-[#19191d] p-3 text-xs text-[#d2cec7]">{!currentPlan || currentPlan.loading ? "Validando plano do flow, sem chamar a API..." : currentPlan.issue ? <span className="text-[#ffb3aa]">{currentPlan.issue}</span> : <><p><strong className="text-[#a9e5c2]">{currentPlan.jobs.length} jobs API</strong> na amostra · {currentPlan.skippedSteps.length} etapas ignoradas. Esta é uma leitura parcial sem escrita, limitada a 25 GETs por job e 75 GETs no flow; pode parar antes dos jobs restantes.</p><details className="mt-2"><summary className="cursor-pointer text-[#ffcb7f]">Ver jobs e etapas ignoradas</summary><div className="mt-2 grid max-h-40 gap-3 overflow-y-auto sm:grid-cols-2"><div><strong>Jobs de amostra</strong><ul className="mt-1 space-y-1">{currentPlan.jobs.map((job) => <li key={job}>{job}</li>)}</ul></div><div><strong>Etapas ignoradas</strong><ul className="mt-1 space-y-1">{currentPlan.skippedSteps.map((step) => <li key={step}>{step}</li>)}</ul></div></div></details></>}</div>}
      <div className="flex flex-wrap gap-2"><button type="button" onClick={() => kind === "flow" ? setProbeConfirm(true) : void start("preflight")} disabled={!selected || !planReady || busy || recovering || !!pollIssue || isRunning} className="rounded-lg border border-[#ffb03f]/45 px-3 py-2 text-xs font-semibold text-[#ffcb7f] disabled:opacity-40">{busy ? "Aguarde..." : "Testar conexão"}</button><button type="button" onClick={() => setConfirm(true)} disabled={!canRun} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] disabled:opacity-40">Executar amostra</button>{isRunning && <button type="button" onClick={() => void cancel()} disabled={busy} className="rounded-lg border border-[#ff9186]/40 px-3 py-2 text-xs text-[#ffb3aa] disabled:opacity-40">Cancelar leitura</button>}</div>
      {selected && !isRunning && <p className="text-xs text-[#92918f]">O teste de conexão é opcional; executar a amostra verifica conexão e mapping em uma única leitura.</p>}
      {recovering && <p role="status" className="text-xs text-[#b9b6b1]">Recuperando o último diário deste cliente...</p>}
      {issue && <p role="alert" className="rounded-lg border border-[#ff9186]/30 bg-[#ff9186]/[.05] p-3 text-xs text-[#ffb3aa]">{issue}</p>}
      {pollIssue && <p role="alert" className="rounded-lg border border-[#ff9186]/30 bg-[#ff9186]/[.05] p-3 text-xs text-[#ffb3aa]">{pollIssue}</p>}
      {run && <div role="status" className="rounded-lg border border-white/10 bg-[#19191d] p-3 text-xs"><div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold text-[#f5f0e7]">{run.operation === "preflight" ? "Teste de conexão" : "Leitura da amostra"} · {run.state === "succeeded" ? "concluída" : run.state === "partial" ? "parcial" : run.state === "failed" ? "com falha" : run.state === "cancelled" ? "cancelada" : run.state === "unknown" ? "resultado incerto" : "em andamento"}</p><p className="font-mono tabular-nums text-[#ffcb7f]">{elapsed(run.createdAt, run.finishedAt, clock)}</p></div>{runProgress(run).planned > 0 && <div className="mt-3" aria-label={`${runProgress(run).finished} de ${runProgress(run).planned} jobs da amostra concluídos`}><div className="flex justify-between gap-2 text-[#d2cec7]"><span>Jobs concluídos na amostra</span><span className="font-mono tabular-nums">{runProgress(run).finished}/{runProgress(run).planned}</span></div><div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-[#ffb03f] transition-[width] duration-500" style={{ width: `${Math.min(100, 100 * runProgress(run).finished / runProgress(run).planned)}%` }} /></div><p className="mt-1 text-[#92918f]">Contagem de jobs; não estima o tempo restante.</p>{runProgress(run).runningJob && <p className="mt-1 text-[#ffcb7f]">Em leitura: {runProgress(run).runningJob?.jobName} · {elapsed(runProgress(run).runningJob!.at, null, clock)}</p>}</div>}<p className="mt-1 text-[#92918f]">{run.events.length} eventos recebidos do executor local.</p>{run.state === "partial" && <p className="mt-1 text-[#ffcb7f]">{run.operation === "preflight" ? "Conexão testada nos jobs API planejados; mapping e etapas ignoradas não foram testados. O flow permanece parcial." : "Os jobs API planejados terminaram; as etapas ignoradas impedem considerar o flow completo."}</p>}{run.skippedSteps.length > 0 && <p className="mt-1 text-[#b9b6b1]">Etapas não executadas: {run.skippedSteps.join(", ")}</p>}{completedGetEvents.length > 0 && <p className="mt-1 text-[#b9b6b1]">GETs registrados nos jobs concluídos: <strong className="font-mono tabular-nums text-[#f5f0e7]">{completedGets}</strong>{run.state === "succeeded" || run.state === "partial" ? " no total desta leitura." : ". O total pode ser maior: um job interrompido pode não ter contagem confiável."}</p>}<ol className="mt-3 max-h-64 space-y-2 overflow-y-auto border-l border-white/15 pl-3">{run.events.map((event) => <li key={event.seq} className="relative text-[#d2cec7]"><span className="absolute -left-[.98rem] top-1 size-1.5 rounded-full bg-[#ffb03f]" /><span className="font-mono text-[#92918f]">{new Date(event.at).toLocaleTimeString("pt-BR")}</span> · {eventLabel(event)}{event.timingsMs && <span className="mt-0.5 block text-[#92918f]">{Object.entries(event.timingsMs).filter(([, value]) => Number.isFinite(value)).map(([stage, value]) => `${stage}: ${(value / 1000).toFixed(2)} s`).join(" · ")}</span>}{event.sourcePrevalidation?.missingSource.length ? <span className="mt-0.5 block text-[#ffcb7f]">Campos não observados nesta amostra: {event.sourcePrevalidation.missingSource.join(", ")}. Podem existir em outros registros.</span> : null}{event.sourcePrevalidation?.nullableTargets.length ? <span className="mt-0.5 block text-[#b9b6b1]">Colunas que podem ficar vazias: {event.sourcePrevalidation.nullableTargets.join(", ")}</span> : null}{event.coverage && <div className="mt-2"><PipelineParentCoverage coverage={event.coverage} /></div>}</li>)}</ol>{run.operation === "preflight" && run.state === "succeeded" && !run.events.some((event) => event.type === "job_failed") && <p className="mt-3 text-[#a7dbb9]">Conexão testada nesta seleção. O mapping será testado apenas na leitura da amostra.</p>}</div>}
      {kind === "job" && selected && <div className="rounded-lg border border-white/10 bg-[#19191d] p-3"><p className="mb-2 text-xs text-[#b9b6b1]">Para ver as células do DataFrame deste job, use a prévia abaixo. O diário acima registra apenas metadados da leitura.</p><PipelineJobPreview key={`${tenantId}:${selection}`} tenantId={tenantId} jobName={selection} /></div>}
      {kind === "flow" && run?.target.type === "flow" && run.operation === "run" && <Link href="/pipelines/flows" className="inline-block text-xs font-semibold text-[#ffcb7f] hover:underline">Acompanhar jobs desta leitura no canvas do flow</Link>}
    </>}
    <Dialog open={probeConfirm} onOpenChange={setProbeConfirm}><DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]"><DialogTitle>Testar conexões do flow?</DialogTitle><DialogDescription className="text-sm text-[#b9b6b1]">O agente fará uma chamada GET para cada um dos {currentPlan?.jobs.length ?? 0} jobs API aptos, em sequência. Esses GETs consomem cota da API de origem. Uma amostra posterior faz novas chamadas e terá limite de 25 GETs por job e 75 no flow. A amostra pode ser executada diretamente, sem este teste separado. Nenhuma etapa STG/DW será executada.</DialogDescription><div className="flex justify-end gap-2"><button type="button" onClick={() => setProbeConfirm(false)} className="rounded-lg border border-white/15 px-3 py-2 text-xs">Voltar</button><button type="button" onClick={() => void start("preflight")} disabled={!canRun} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] disabled:opacity-40">Testar {currentPlan?.jobs.length ?? 0} conexões</button></div></DialogContent></Dialog>
    <Dialog open={confirm} onOpenChange={setConfirm}><DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]"><DialogTitle>Executar leitura de amostra?</DialogTitle><DialogDescription className="text-sm text-[#b9b6b1]">{kind === "job" ? `Consultar até ${rows} linhas de “${selection}”?` : `Consultar até ${rows} linhas de cada um dos ${currentPlan?.jobs.length ?? 0} jobs API aptos neste flow? As ${currentPlan?.skippedSteps.length ?? 0} etapas ignoradas não serão executadas.`} Cada job pode fazer até 25 GETs, com teto de 75 GETs no flow. Se o orçamento acabar, a leitura pode parar após alguns jobs; os restantes não serão consultados. A leitura testa conexão e mapping; o agente não insere STG/DW nem atualiza Power BI.</DialogDescription><div className="flex justify-end gap-2"><button type="button" onClick={() => setConfirm(false)} className="rounded-lg border border-white/15 px-3 py-2 text-xs">Voltar</button><button type="button" onClick={() => void start("run")} disabled={!canRun} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] disabled:opacity-40">Confirmar leitura</button></div></DialogContent></Dialog>
  </section>;
}
