"use client";

import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";

export type DraftValidationItem = {
  id: string;
  kind: "tenant" | "source" | "job" | "mapping" | "flow";
  name: string;
  status: "valid_draft" | "unverified_database" | "missing_reference" | "invalid_draft";
  databaseVerified: false;
  stgTableObserved?: { schema: string; name: string; capturedAt: string };
  stgColumnsObserved?: { schema: string; table: string; capturedAt: string; matched: number; missing: number; total: number; missingTargets: string[] };
  prevalidation?: {
    state: "confirmed" | "observed" | "unverified";
    source: "confirmed" | "observed" | "unverified";
    stg: "confirmed" | "observed" | "unverified";
    sourceEvidence: string | null;
    observedAt: string | null;
    matchedSource: number;
    missingSource: string[];
    missingTargets: string[];
    issues: Array<{ code: string; severity: "info" | "warning" | "error" }>;
  };
  issues: Array<{ code: string; message: string }>;
  review?: { state: "needs_runtime_review" | "metadata_only" | "manual"; issues: Array<{ code: string; field: string; message: string }> };
};

type DraftValidation = {
  tenantId: string;
  summary: { validDraft: number; unverifiedDatabase: number; missingReference: number; invalidDraft: number; needsRuntimeReview?: number; runtimeIssues?: number };
  items: DraftValidationItem[];
};

function readError(payload: unknown, fallback: string) {
  return payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string" ? payload.error : fallback;
}

export function useDraftValidation(tenantId: string, reload: number) {
  const [response, setResponse] = useState<DraftValidation | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setResponse(null);
    setError(null);
    if (!tenantId) { setLoading(false); return; }
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      try {
        const request = await fetch(`/api/pipelines/config-drafts/validation?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        const payload: DraftValidation & { error?: string } = await request.json().catch(() => ({} as DraftValidation));
        if (!request.ok || payload.tenantId !== tenantId || !Array.isArray(payload.items) || !payload.summary) {
          throw new Error(readError(payload, "Não foi possível validar as referências."));
        }
        if (!controller.signal.aborted) setResponse(payload);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Falha ao validar referências.");
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [tenantId, reload]);

  return { result: response?.tenantId === tenantId ? response : null, loading, error };
}

export function DraftValidationSummary({ result, loading, error, onRetry }: {
  result: DraftValidation | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const jobs = result?.items.filter((item) => item.kind === "job") ?? [];
  const sourceObserved = jobs.filter((item) => item.prevalidation?.source === "observed").length;
  const sourceConfirmed = jobs.filter((item) => item.prevalidation?.source === "confirmed").length;
  const sourceUnverified = jobs.length - sourceObserved - sourceConfirmed;
  const stgTables = jobs.filter((item) => item.stgTableObserved).length;
  const stgMappings = result?.items.filter((item) => item.kind === "mapping" && item.stgColumnsObserved).length ?? 0;
  const stgObservedAt = jobs.find((item) => item.stgTableObserved)?.stgTableObserved?.capturedAt;
  return <section aria-label="Validação dos rascunhos" className="rounded-xl border border-white/10 bg-[#202126] px-4 py-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold text-[#f5f0e7]">Referências dos rascunhos</p><span className="text-[#92918f]">Análise de metadados · não publica nem executa</span></div>
    {error ? <p role="alert" className="mt-2 text-[#ffb3aa]">{error} <button type="button" onClick={onRetry} className="font-semibold underline">Tentar novamente</button></p>
      : loading || !result ? <p role="status" className="mt-2 text-[#b9b6b1]">Verificando referências...</p>
      : <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[#b9b6b1]"><span><strong className="text-[#a7dbb9]">{result.summary.validDraft}</strong> coerentes</span><span><strong className="text-[#ffcb7f]">{result.summary.unverifiedDatabase}</strong> banco não verificado</span><span><strong className="text-[#ffb3aa]">{result.summary.missingReference}</strong> referências ausentes</span><span><strong className="text-[#ffb3aa]">{result.summary.invalidDraft}</strong> precisam correção</span><span className="text-[#92918f]">Inclui flows salvos neste cliente.</span></div>}
    {!loading && !error && jobs.length > 0 && <p className="mt-2 text-[#b9b6b1]">Campos de origem dos jobs: <strong className="text-[#a7dbb9]">{sourceObserved} {sourceObserved === 1 ? "observado parcialmente" : "observados parcialmente"}</strong> · <strong className="text-[#ffcb7f]">{sourceUnverified} {sourceUnverified === 1 ? "não verificado" : "não verificados"}</strong>{sourceConfirmed > 0 ? ` · ${sourceConfirmed} ${sourceConfirmed === 1 ? "confirmado" : "confirmados"} por metadados` : ""}. Cabeçalhos não comprovam os valores nem a carga.</p>}
    {!loading && !error && stgTables > 0 && <p className="mt-2 text-[#b9b6b1]">Estrutura STG observada: <strong className="text-[#a7dbb9]">{stgTables} tabelas</strong> e <strong className="text-[#a7dbb9]">{stgMappings} mappings</strong>{stgObservedAt ? ` · ${new Date(stgObservedAt).toLocaleString("pt-BR")}` : ""}. Esta leitura de nomes não verifica dados nem autoriza carga.</p>}
  </section>;
}

export function LocalStgSchemaCheck({ tenantId, onObserved }: { tenantId: string; onObserved: () => void }) {
  const [capability, setCapability] = useState<{ tenantId: string; enabled: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setCapability(null); setError(null); setMessage(null);
    if (!tenantId) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/pipelines/local-stg-schema?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        const payload: { enabled?: unknown } = await response.json().catch(() => ({}));
        if (!controller.signal.aborted) setCapability({ tenantId, enabled: response.ok && payload.enabled === true });
      } catch { if (!controller.signal.aborted) setCapability({ tenantId, enabled: false }); }
    }
    void load();
    return () => controller.abort();
  }, [tenantId]);

  if (capability?.tenantId !== tenantId || !capability.enabled) return null;

  async function verify() {
    if (busy) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      const response = await fetch("/api/pipelines/local-stg-schema", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ tenantId }),
      });
      const payload: { error?: unknown; tableCount?: unknown; capturedAt?: unknown } = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Não foi possível observar a estrutura STG.");
      const count = typeof payload.tableCount === "number" && Number.isSafeInteger(payload.tableCount) ? payload.tableCount : null;
      setMessage(`${count === null ? "Estrutura STG lida" : `${count} tabelas STG lidas`} sem consultar registros. A validação foi atualizada; confira as pendências abaixo.`);
      onObserved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao verificar a estrutura STG."); }
    finally { setBusy(false); }
  }

  return <section aria-label="Verificação local da STG" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#202126] px-4 py-3 text-xs">
    <div><h2 className="font-semibold text-[#f5f0e7]">Estrutura das tabelas STG</h2><p className="mt-1 text-[#b9b6b1]">Leia explicitamente nomes de tabelas e colunas do MySQL local com a conta somente leitura. A observação é temporária; não consulta linhas, publica rascunhos ou executa cargas.</p></div>
    <button type="button" onClick={() => void verify()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-[#ffb03f]/45 px-3 py-2 font-semibold text-[#ffcb7f] hover:bg-[#ffb03f]/10 disabled:opacity-40">{busy && <LoaderCircle className="size-3.5 animate-spin" />}{busy ? "Verificando STG..." : "Verificar tabelas STG"}</button>
    {error && <p role="alert" className="w-full text-[#ffb3aa]">{error}</p>}
    {message && <p role="status" className="w-full text-[#a7dbb9]">{message}</p>}
  </section>;
}

export function DraftValidationDetails({ item }: { item: DraftValidationItem | null | undefined }) {
  if (!item) return <span className="block text-[.6875rem] text-[#92918f]">Validação pendente · rascunho não publicado</span>;
  const label = item.status === "valid_draft" ? "Referências coerentes" : item.status === "unverified_database" ? "Banco não verificado" : item.status === "missing_reference" ? "Referência ausente" : "Precisa de correção";
  const tone = item.status === "valid_draft" ? "text-[#a7dbb9]" : item.status === "unverified_database" ? "text-[#ffcb7f]" : "text-[#ffb3aa]";
  return <span className="block space-y-0.5 text-[.6875rem]">
    <span className={`block font-medium ${tone}`}>{label} · rascunho não publicado</span>
    {item.stgTableObserved && <span className="block text-[#a7dbb9]">Tabela observada: {item.stgTableObserved.schema}.{item.stgTableObserved.name}</span>}
    {item.stgColumnsObserved && <span className={`block ${item.stgColumnsObserved.missing ? "text-[#ffb3aa]" : "text-[#a7dbb9]"}`}>
      Campos STG observados: {item.stgColumnsObserved.matched}/{item.stgColumnsObserved.total}
      {item.stgColumnsObserved.missing ? ` · ${item.stgColumnsObserved.missing} ausente(s)` : ""}
    </span>}
    {item.prevalidation && <span className="block text-[#b9b6b1]">Origem: {evidenceLabel(item.prevalidation.source)} · STG: {evidenceLabel(item.prevalidation.stg)}</span>}
    {item.issues.slice(0, 2).map((entry, index) => <span key={`${entry.code}-${index}`} className="block text-[#b9b6b1]">{entry.message}</span>)}
    {item.issues.length > 2 && <span className="block text-[#92918f]">+{item.issues.length - 2} pendências. Abra para revisar.</span>}
    {item.issues.length > 0 && <span className="block text-[#ffb03f]">Abra o item para corrigir.</span>}
  </span>;
}

function evidenceLabel(state: "confirmed" | "observed" | "unverified"): string {
  return state === "confirmed" ? "confirmado por metadados" : state === "observed" ? "observado parcialmente" : "não verificado";
}

export function DraftPrevalidation({ item }: { item: DraftValidationItem | null | undefined }) {
  const check = item?.prevalidation;
  if (!check) return null;
  return <section aria-label="Pré-validação de campos" className="rounded-lg border border-white/10 bg-[#19191d] p-3 text-xs">
    <h3 className="font-semibold text-[#f5f0e7]">Pré-validação dos campos</h3>
    <p className="mt-1 text-[#b9b6b1]">Origem: <strong className="text-[#f5f0e7]">{evidenceLabel(check.source)}</strong> · STG: <strong className="text-[#f5f0e7]">{evidenceLabel(check.stg)}</strong></p>
    {check.sourceEvidence && <p className="mt-1 text-[#92918f]">Evidência da origem: {check.sourceEvidence}{check.observedAt ? ` · ${new Date(check.observedAt).toLocaleString("pt-BR")}` : ""}</p>}
    {check.missingSource.length > 0 && <p className="mt-2 text-[#ffcb7f]">Campos não encontrados na origem observada: {check.missingSource.join(", ")}. Se a evidência veio de amostra, isso não confirma ausência na API inteira.</p>}
    {check.missingTargets.length > 0 && <p className="mt-2 text-[#ffb3aa]">Campos de destino ausentes na STG observada: {check.missingTargets.join(", ")}.</p>}
    {check.source === "unverified" && <p className="mt-2 text-[#92918f]">Ainda não há metadados confiáveis dos campos de origem. Execute uma amostra local para observá-los.</p>}
    <p className="mt-2 text-[#92918f]">Esta revisão de metadados não executa a carga.</p>
  </section>;
}

export function MappingSchemaReview({ item }: { item: DraftValidationItem | null | undefined }) {
  if (item?.kind !== "mapping") return null;
  const observed = item.stgColumnsObserved;
  if (!observed) return <section aria-label="Campos de destino na STG" className="rounded-lg border border-white/10 bg-[#19191d] px-3 py-3 text-xs">
    <h3 className="font-semibold text-[#f5f0e7]">Campos de destino na STG</h3>
    <p className="mt-1 text-[#ffcb7f]">Ainda não verificados para este mapping.</p>
    <p className="mt-1 text-[#92918f]">Para comparar os campos de destino, é necessária uma estrutura STG recente e um único job vinculado a este mapping. Leituras da origem, seja API, arquivo, planilha ou banco, não verificam a STG.</p>
  </section>;
  return <section aria-label="Campos de destino na STG" className="rounded-lg border border-white/10 bg-[#19191d] px-3 py-3 text-xs">
    <h3 className="font-semibold text-[#f5f0e7]">Campos de destino na STG observada</h3>
    <p className="mt-1 text-[#b9b6b1]">Estrutura observada em {new Date(observed.capturedAt).toLocaleString("pt-BR")} · {observed.schema}.{observed.table} · {observed.matched}/{observed.total} campos encontrados.</p>
    {observed.missingTargets.length > 0 && <div className="mt-2 max-h-24 overflow-y-auto pr-1 text-[#ffb3aa]">Confira os campos ausentes: <span className="break-words font-medium">{observed.missingTargets.join(", ")}</span></div>}
    <p className="mt-1 text-[#92918f]">A leitura da estrutura não confirma a carga nem publica o mapping.</p>
  </section>;
}
