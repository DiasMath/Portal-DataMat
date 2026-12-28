"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, LoaderCircle, Plus, RefreshCcw, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DraftPrevalidation, DraftValidationSummary, LocalStgSchemaCheck, MappingSchemaReview, useDraftValidation } from "./PipelinesDraftValidation";
import { PipelinesDraftPrecheck } from "./PipelinesDraftPrecheck";
import { PipelinesDraftList, PipelinesReviewTotals, PipelinesRuntimeReview } from "./PipelinesDraftList";
import { PipelinesExistingConfig } from "./PipelinesExistingConfig";
import { PipelinesAdvancedFields } from "./PipelinesAdvancedFields";
import { PipelinesJobTableField } from "./PipelinesJobTableField";
import { PipelinesDraftApiPreview } from "./PipelinesDraftApiPreview";
import { PipelinesSheetsPreview } from "./PipelinesSheetsPreview";
import { PipelinesSqlSourceReview } from "./PipelinesSqlSourceReview";
import { PipelinesFileSourceReview } from "./PipelinesFileSourceReview";
import { PipelinesSheetsSourceReview } from "./PipelinesSheetsSourceReview";
import { PipelinesDriveSourceReview } from "./PipelinesDriveSourceReview";
import { usePipelineTenant } from "./usePipelineTenant";

type Kind = "tenant" | "source" | "job" | "mapping";
type FieldPair = { source: string; target: string };
type DraftSummary = { id: string; kind: Kind; name: string; revision: number; updatedAt: string; origin?: "imported" | "manual" };
type Draft = DraftSummary & { tenantId: string; createdAt: string; config: Record<string, unknown> };
const kinds: Array<{ id: Kind; label: string }> = [
  { id: "tenant", label: "Cliente" }, { id: "source", label: "Fonte" },
  { id: "job", label: "Job" }, { id: "mapping", label: "Mapping" },
];
const inputClass = "w-full rounded-lg border border-white/15 bg-[#17181c] px-3 py-2 text-sm text-[#f5f0e7] outline-none focus:border-[#ffb03f]";

function defaults(kind: Kind): Record<string, unknown> {
  if (kind === "tenant") return { displayName: "", timezone: "America/Sao_Paulo" };
  if (kind === "source") return { type: "api", connectionRef: "", objectRef: "" };
  if (kind === "job") return { mode: "full", sourceRef: "", mappingRef: "", stgTable: "" };
  return { fields: [{ source: "", target: "" }] };
}

function readError(payload: unknown, fallback: string) {
  return payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string" ? payload.error : fallback;
}

function fieldPairs(config: Record<string, unknown>): FieldPair[] {
  return Array.isArray(config.fields) ? config.fields.filter((row): row is FieldPair => !!row && typeof row.source === "string" && typeof row.target === "string") : [];
}

function formIssue(kind: Kind, name: string, config: Record<string, unknown>) {
  if (name.trim().length < 2) return "Informe um nome com pelo menos 2 caracteres.";
  if (kind === "mapping") {
    const fields = fieldPairs(config);
    if (!fields.length || fields.some((row) => !row.source.trim() || !row.target.trim())) return "Preencha pelo menos um par de origem e destino.";
    const targets = fields.map((row) => row.target.trim().normalize("NFKC").toLocaleLowerCase("pt-BR"));
    if (new Set(targets).size !== targets.length) return "Há campos de destino repetidos.";
    return null;
  }
  const required = kind === "tenant" ? ["displayName", "timezone"] : kind === "source" ? ["connectionRef", "objectRef"] : ["sourceRef", "mappingRef", "stgTable"];
  return required.some((key) => !String(config[key] ?? "").trim()) ? "Preencha todos os campos obrigatórios." : null;
}

function ConfigFields({ kind, tenantId, config, references, onChange }: { kind: Kind; tenantId: string; config: Record<string, unknown>; references: { sources: string[]; mappings: string[] }; onChange: (next: Record<string, unknown>) => void }) {
  const value = (key: string) => String(config[key] ?? "");
  const set = (key: string, next: string) => onChange({ ...config, [key]: next });
  const field = (key: string, label: string, hint?: string) => <label key={key} className="block space-y-1.5"><span className="text-xs font-medium text-[#d2cec7]">{label}</span><input value={value(key)} onChange={(event) => set(key, event.target.value)} className={inputClass} />{hint && <span className="block text-[.6875rem] text-[#92918f]">{hint}</span>}</label>;
  const referenceField = (key: "sourceRef" | "mappingRef", label: string, names: string[]) => {
    const listId = `pipeline-${key}-${tenantId}`;
    return <label className="block space-y-1.5"><span className="text-xs font-medium text-[#d2cec7]">{label}</span><input value={value(key)} onChange={(event) => set(key, event.target.value)} list={names.length ? listId : undefined} autoComplete="off" className={inputClass} /><span className="block text-[.6875rem] text-[#92918f]">{names.length ? "Escolha um rascunho salvo ou informe uma referência existente." : "Nenhum rascunho salvo deste tipo neste cliente. Informe uma referência existente ou cadastre o rascunho primeiro."}</span>{names.length > 0 && <datalist id={listId}>{names.map((name) => <option key={name} value={name} />)}</datalist>}</label>;
  };
  const select = (key: string, label: string, choices: Array<{ value: string; label: string }>) => <label key={key} className="block space-y-1.5"><span className="text-xs font-medium text-[#d2cec7]">{label}</span><select value={value(key)} onChange={(event) => set(key, event.target.value)} className={inputClass}>{choices.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>;
  if (kind === "tenant") return <>{field("displayName", "Nome exibido")}{field("timezone", "Fuso IANA", "Exemplo: America/Sao_Paulo")}<PipelinesAdvancedFields kind={kind} config={config} onChange={onChange} /></>;
  if (kind === "source") return <>{select("type", "Tipo", [{ value: "api", label: "API" }, { value: "database", label: "Banco" }, { value: "file", label: "Arquivo" }, { value: "google_sheets", label: "Google Sheets" }, { value: "google_drive", label: "Google Drive" }])}{field("connectionRef", "Alias da conexão", "Apenas nome lógico; nenhuma credencial ou URL.")}{field("objectRef", "Alias do objeto", value("type") === "database" ? "Para ler colunas localmente, informe schema.tabela autorizada." : "Apenas nome lógico, sem caminho ou endpoint.")}<PipelinesAdvancedFields kind={kind} config={config} onChange={onChange} /></>;
  if (kind === "job") return <>{select("mode", "Modo", [{ value: "full", label: "Completo" }, { value: "incremental", label: "Incremental" }, { value: "preview", label: "Prévia" }])}{value("mode") === "preview" && <p role="note" className="rounded-lg border border-[#ffb03f]/25 bg-[#ffb03f]/[.05] px-3 py-2 text-xs text-[#e2c79c]">Este rascunho descreve um job; não executa prévia. A prévia manual usa um job local autorizado na fila de comandos. O cadastro atual ainda pede referências de mapping e STG.</p>}{referenceField("sourceRef", "Fonte", references.sources)}{referenceField("mappingRef", "Mapping", references.mappings)}<PipelinesJobTableField tenantId={tenantId} value={value("stgTable")} onChange={(next) => set("stgTable", next)} /><PipelinesAdvancedFields kind={kind} config={config} onChange={onChange} /></>;
  const fields = fieldPairs(config);
  return <div className="space-y-3"><div className="flex items-center justify-between gap-2"><span className="text-xs font-medium text-[#d2cec7]">Campos · origem → destino</span><button type="button" disabled={fields.length >= 100} onClick={() => onChange({ ...config, fields: [...fields, { source: "", target: "" }] })} className="rounded-lg border border-white/15 px-2 py-1 text-xs text-[#ffb03f] disabled:opacity-40">+ Campo</button></div>{fields.map((row, index) => <div key={index} className="grid gap-2 rounded-lg border border-white/10 bg-[#19191d] p-2 sm:grid-cols-[1fr_1fr_auto]"><label className="space-y-1"><span className="text-[.6875rem] text-[#aaa8a3]">Origem</span><input value={row.source} onChange={(event) => onChange({ ...config, fields: fields.map((item, at) => at === index ? { ...item, source: event.target.value } : item) })} className={inputClass} /></label><label className="space-y-1"><span className="text-[.6875rem] text-[#aaa8a3]">Destino</span><input value={row.target} onChange={(event) => onChange({ ...config, fields: fields.map((item, at) => at === index ? { ...item, target: event.target.value } : item) })} className={inputClass} /></label><button type="button" onClick={() => onChange({ ...config, fields: fields.filter((_, at) => at !== index) })} aria-label={`Remover campo ${index + 1}`} className="self-end rounded-lg p-2 text-[#aaa8a3] hover:text-[#ff9186]"><Trash2 className="size-4" /></button></div>)}<PipelinesAdvancedFields kind={kind} config={config} onChange={onChange} /></div>;
}

export function PipelinesCatalog() {
  const [tenantIds, setTenantIds] = useState<string[]>([]);
  const [selectedTenantId, setTenantId] = usePipelineTenant();
  const tenantId = tenantIds.includes(selectedTenantId) ? selectedTenantId : tenantIds[0] ?? "";
  const [tenantError, setTenantError] = useState<string | null>(null);
  const [tenantReload, setTenantReload] = useState(0);
  const [kind, setKind] = useState<Kind>("source");
  const [items, setItems] = useState<DraftSummary[]>([]);
  const [itemsKey, setItemsKey] = useState("");
  const currentItemsKey = `${tenantId}:${kind}`;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [validationReload, setValidationReload] = useState(0);
  const [open, setOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailFailed, setDetailFailed] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [name, setName] = useState("");
  const [config, setConfig] = useState<Record<string, unknown>>(defaults("source"));
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const detailRequest = useRef<AbortController | null>(null);
  const [formTenantId, setFormTenantId] = useState("");
  const initialForm = useRef("");
  const validation = useDraftValidation(tenantId, reload + validationReload);
  const references = {
    sources: [...new Set(validation.result?.items.filter((item) => item.kind === "source").map((item) => item.name) ?? [])],
    mappings: [...new Set(validation.result?.items.filter((item) => item.kind === "mapping").map((item) => item.name) ?? [])],
  };
  const formDirty = open && !detailLoading && JSON.stringify({ name, config }) !== initialForm.current;
  const closeForm = () => {
    if (busy) return;
    if (detailLoading) { detailRequest.current?.abort(); detailRequest.current = null; setDetailLoading(false); setOpen(false); return; }
    if (formDirty) { setDiscardOpen(true); return; }
    setOpen(false);
  };

  useEffect(() => {
    const controller = new AbortController();
    async function loadTenants() {
      try {
        const response = await fetch("/api/pipelines/flows/tenants", { cache: "no-store", signal: controller.signal });
        const payload: { tenants?: string[]; error?: string } = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(payload.tenants)) throw new Error(readError(payload, "Não foi possível listar clientes."));
        if (controller.signal.aborted) return;
        setTenantIds(payload.tenants);
        setTenantError(null);
      } catch (cause) { if (!controller.signal.aborted) setTenantError(cause instanceof Error ? cause.message : "Falha ao listar clientes."); }
    }
    void loadTenants();
    return () => controller.abort();
  }, [tenantReload]);

  useEffect(() => {
    if (!tenantId || !tenantIds.includes(tenantId)) return;
    const controller = new AbortController();
    async function loadItems() {
      setLoading(true); setError(null);
      try {
        const response = await fetch(`/api/pipelines/config-drafts?tenantId=${encodeURIComponent(tenantId)}&kind=${kind}`, { cache: "no-store", signal: controller.signal });
        const payload: { items?: DraftSummary[]; error?: string } = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(payload.items)) throw new Error(readError(payload, "Não foi possível carregar os rascunhos."));
        if (!controller.signal.aborted) { setItems(payload.items.filter((item) => item.kind === kind)); setItemsKey(`${tenantId}:${kind}`); }
      } catch (cause) { if (!controller.signal.aborted) { setItems([]); setItemsKey(`${tenantId}:${kind}`); setError(cause instanceof Error ? cause.message : "Falha ao carregar rascunhos."); } }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void loadItems();
    return () => controller.abort();
  }, [tenantId, tenantIds, kind, reload]);

  const newDraft = () => { detailRequest.current?.abort(); setFormTenantId(tenantId); const nextConfig = defaults(kind); setDetailFailed(false); setDraft(null); setName(""); setConfig(nextConfig); initialForm.current = JSON.stringify({ name: "", config: nextConfig }); setFormError(null); setConflict(false); setOpen(true); };
  const openDraft = async (id: string) => {
    detailRequest.current?.abort();
    setFormTenantId(tenantId);
    const controller = new AbortController();
    detailRequest.current = controller;
    setOpen(true); setDetailLoading(true); setDetailFailed(false); setFormError(null); setConflict(false); setDraft(null);
    try {
      const response = await fetch(`/api/pipelines/config-drafts/${encodeURIComponent(id)}?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
      const payload: { item?: Draft; error?: string } = await response.json().catch(() => ({}));
      if (controller.signal.aborted || detailRequest.current !== controller) return;
      if (!response.ok || !payload.item || payload.item.tenantId !== tenantId || payload.item.kind !== kind) throw new Error(readError(payload, "Não foi possível abrir o rascunho."));
      setDraft(payload.item); setName(payload.item.name); setConfig(payload.item.config); initialForm.current = JSON.stringify({ name: payload.item.name, config: payload.item.config });
    } catch (cause) { if (!controller.signal.aborted && detailRequest.current === controller) { setDetailFailed(true); setFormError(cause instanceof Error ? cause.message : "Falha ao abrir rascunho."); } }
    finally { if (detailRequest.current === controller) { detailRequest.current = null; setDetailLoading(false); } }
  };
  const save = async () => {
    if (busy || detailLoading || detailFailed || !tenantIds.includes(tenantId)) return;
    if (formTenantId !== tenantId) { setFormError("O cliente selecionado mudou. Feche este formulário e abra o rascunho novamente."); return; }
    const issue = formIssue(kind, name, config);
    if (issue) { setFormError(issue); return; }
    setBusy(true); setFormError(null); setConflict(false);
    try {
      const response = await fetch(draft ? `/api/pipelines/config-drafts/${encodeURIComponent(draft.id)}?tenantId=${encodeURIComponent(tenantId)}` : "/api/pipelines/config-drafts", {
        method: draft ? "PUT" : "POST", headers: { "Content-Type": "application/json", ...(draft ? { "If-Match": `"rev-${draft.revision}"` } : {}) },
        body: JSON.stringify({ tenantId, kind, name: name.trim(), config }),
      });
      const payload: { item?: Draft; error?: string } = await response.json().catch(() => ({}));
      if (response.status === 409) { setConflict(true); throw new Error("Este rascunho mudou em outra sessão. Reabra a versão atual antes de salvar."); }
      if (!response.ok || !payload.item) throw new Error(readError(payload, "Não foi possível salvar o rascunho."));
      setOpen(false); setReload((value) => value + 1);
    } catch (cause) { setFormError(cause instanceof Error ? cause.message : "Falha ao salvar rascunho."); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!draft || busy) return;
    if (formTenantId !== tenantId) { setDeleteOpen(false); setFormError("O cliente selecionado mudou. Feche este formulário e abra o rascunho novamente."); return; }
    setBusy(true); setFormError(null);
    try {
      const response = await fetch(`/api/pipelines/config-drafts/${encodeURIComponent(draft.id)}?tenantId=${encodeURIComponent(tenantId)}`, { method: "DELETE", headers: { "If-Match": `"rev-${draft.revision}"` } });
      if (!response.ok) { const payload = await response.json().catch(() => ({})); throw new Error(readError(payload, "Não foi possível excluir o rascunho.")); }
      setDeleteOpen(false); setOpen(false); setReload((value) => value + 1);
    } catch (cause) { setDeleteOpen(false); setFormError(cause instanceof Error ? cause.message : "Falha ao excluir rascunho."); }
    finally { setBusy(false); }
  };

  return <main className="brand-page min-h-[calc(100vh-4rem)] px-4 pb-7 pt-4 md:px-6">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4"><div><p className="text-[.625rem] font-semibold uppercase tracking-[.14em] text-[#ffb03f]">PIPELINES / CONFIGURAÇÃO</p><h1 className="text-xl font-semibold text-[#f5f0e7]">Rascunhos</h1><p className="mt-1 text-xs text-[#b9b6b1]">Salvar aqui não publica arquivos nem altera a carga local.</p></div><div className="flex items-center gap-2"><label className="text-xs text-[#b9b6b1]">Cliente <select value={tenantId} disabled={!tenantIds.length || open} onChange={(event) => setTenantId(event.target.value)} className="ml-1 rounded-lg border border-white/15 bg-[#202126] px-2 py-2 text-xs text-[#f5f0e7] disabled:opacity-40">{!tenantIds.length && <option value="">Carregando...</option>}{tenantIds.map((id) => <option key={id} value={id}>{id === "DEMO_ISOLADA" ? "Demonstração" : id}</option>)}</select></label><button type="button" onClick={() => setReload((value) => value + 1)} disabled={loading || !tenantId} aria-label="Atualizar rascunhos" className="rounded-lg border border-white/15 p-2 text-[#b9b6b1] hover:text-[#ffb03f] disabled:opacity-40"><RefreshCcw className={`size-4 ${loading ? "animate-spin" : ""}`} /></button></div></header>
    <section className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ffb03f]/20 bg-[#ffb03f]/[.04] px-4 py-3"><div><h2 className="text-sm font-semibold text-[#f5f0e7]">Teste rápido de uma API nova</h2><p className="mt-1 text-xs text-[#b9b6b1]">Teste conexão, mapping e DataFrame localmente sem salvar URL ou gravar STG/DW. Rascunhos abaixo permanecem separados.</p></div><PipelinesDraftApiPreview key={tenantId} tenantId={tenantId} mappingOptions={validation.result?.items.filter((item) => item.kind === "mapping").map((item) => ({ id: item.id, name: item.name })) ?? []} /></section>
    {tenantId && tenantId !== "DEMO_ISOLADA" && <PipelinesSheetsPreview key={tenantId} tenantId={tenantId} onObserved={() => setValidationReload((value) => value + 1)} />}
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><div role="group" aria-label="Tipo de rascunho" className="flex flex-wrap gap-1 rounded-lg border border-white/10 bg-[#202126] p-1">{kinds.map((item) => <button key={item.id} type="button" aria-pressed={kind === item.id} onClick={() => setKind(item.id)} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${kind === item.id ? "bg-[#ffb03f]/10 text-[#ffb03f]" : "text-[#b9b6b1] hover:text-[#f5f0e7]"}`}>{item.label}</button>)}</div><button type="button" onClick={newDraft} disabled={!tenantId || !!tenantError} className="inline-flex items-center gap-1.5 rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] hover:bg-[#ffc16a] disabled:opacity-40"><Plus className="size-3.5" />Nov{kind === "source" ? "a" : "o"} {kinds.find((item) => item.id === kind)?.label.toLowerCase()}</button></div>
    <PipelinesExistingConfig tenantId={tenantId} reload={reload} onImported={() => setReload((value) => value + 1)} />
    {tenantId && <div className="mt-4"><DraftValidationSummary result={validation.result} loading={validation.loading} error={validation.error} onRetry={() => setValidationReload((value) => value + 1)} /><LocalStgSchemaCheck key={tenantId} tenantId={tenantId} onObserved={() => setValidationReload((value) => value + 1)} /><PipelinesReviewTotals summary={validation.result?.summary} /></div>}
    <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_17rem]"><section aria-label="Rascunhos salvos" className="min-w-0 overflow-hidden rounded-xl border border-white/10 bg-[#202126]">{tenantError ? <div role="alert" className="p-5 text-sm text-[#ffb3aa]">{tenantError}<button type="button" onClick={() => setTenantReload((value) => value + 1)} className="ml-3 text-xs font-semibold underline">Tentar novamente</button></div> : loading || !tenantId || itemsKey !== currentItemsKey ? <div role="status" className="space-y-2 p-4"><div className="brand-skeleton h-12 rounded" /><div className="brand-skeleton h-12 rounded" /></div> : error ? <div role="alert" className="p-5 text-sm text-[#ffb3aa]">{error}<button type="button" onClick={() => setReload((value) => value + 1)} className="ml-3 text-xs font-semibold underline">Tentar novamente</button></div> : items.length === 0 ? <div className="p-6 text-sm text-[#b9b6b1]">Ainda não há rascunhos deste tipo para {tenantId}.</div> : <PipelinesDraftList key={`${tenantId}:${kind}`} tenantId={tenantId} kind={kind} items={items} validationItems={validation.result?.items} onOpen={(id) => void openDraft(id)} />}</section><aside className="h-fit rounded-xl border border-white/10 bg-[#202126] p-4"><p className="text-[.625rem] font-semibold uppercase tracking-[.13em] text-[#ffb03f]">FONTE DE VERDADE</p><h2 className="mt-1 text-sm font-semibold">Observado x rascunho</h2><p className="mt-2 text-xs leading-relaxed text-[#b9b6b1]">Esta lista guarda propostas editáveis no Portal. O inventário observado é uma leitura da configuração local e não muda quando você salva um rascunho.</p><Link href="/pipelines/jobs" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#ffb03f] hover:underline">Ver inventário observado<ArrowRight className="size-3.5" /></Link><Link href="/pipelines/flows" className="mt-3 flex items-center gap-1 text-xs font-semibold text-[#ffb03f] hover:underline">Abrir canvas de flows<ArrowRight className="size-3.5" /></Link></aside></div>
    <Dialog open={open} onOpenChange={(next) => { if (!next) closeForm(); }}><DialogContent showCloseButton={false} className="flex max-h-[min(82vh,42rem)] max-w-xl flex-col gap-0 overflow-hidden border-white/15 bg-[#202126] p-0 text-[#f5f0e7]"><div className="border-b border-white/10 px-4 py-3"><DialogTitle className="text-base">{draft ? "Editar" : kind === "source" ? "Nova" : "Novo"} {kinds.find((item) => item.id === kind)?.label.toLowerCase()}</DialogTitle><DialogDescription className="mt-1 text-xs text-[#b9b6b1]">Rascunho do cliente {formTenantId}. Esta ação não publica no pipeline local.</DialogDescription></div>{detailLoading ? <div role="status" className="flex items-center gap-2 p-5 text-sm text-[#b9b6b1]"><LoaderCircle className="size-4 animate-spin" />Carregando rascunho...</div> : detailFailed ? <div role="alert" className="p-5 text-sm text-[#ffb3aa]">{formError}</div> : <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4"><label className="block space-y-1.5"><span className="text-xs font-medium text-[#d2cec7]">Nome</span><input value={name} onChange={(event) => { setName(event.target.value); setFormError(null); }} className={inputClass} /></label><ConfigFields kind={kind} tenantId={formTenantId} config={config} references={references} onChange={(next) => { setConfig(next); setFormError(null); }} />{kind === "source" && <PipelinesSqlSourceReview tenantId={formTenantId} name={name} config={config} onObserved={() => setValidationReload((value) => value + 1)} />}{kind === "source" && <PipelinesFileSourceReview tenantId={formTenantId} name={name} config={config} onObserved={() => setValidationReload((value) => value + 1)} />}{kind === "source" && <PipelinesSheetsSourceReview tenantId={formTenantId} name={name} config={config} onObserved={() => setValidationReload((value) => value + 1)} />}{kind === "source" && <PipelinesDriveSourceReview tenantId={formTenantId} name={name} config={config} onObserved={() => setValidationReload((value) => value + 1)} />}<PipelinesDraftPrecheck tenantId={formTenantId} kind={kind} name={name} config={config} id={draft?.id} revision={draft?.revision} />{draft && formDirty && <p role="status" className="rounded-lg border border-[#ffb03f]/25 bg-[#ffb03f]/[.05] px-3 py-2 text-xs text-[#ffcb7f]">Rascunho alterado. A análise da versão salva está oculta; use Pré-validar para conferir estes campos. Ao salvar, a listagem será atualizada.</p>}{draft && !formDirty && kind === "mapping" && <MappingSchemaReview item={validation.result?.items.find((item) => item.id === draft.id)} />}{draft && !formDirty && kind === "job" && <DraftPrevalidation item={validation.result?.items.find((item) => item.id === draft.id)} />}{draft && !formDirty && <PipelinesRuntimeReview validationItems={validation.result?.items} draftId={draft.id} />}{formError && <p role="alert" className="rounded-lg border border-[#ff9186]/30 bg-[#ff9186]/[.05] px-3 py-2 text-xs text-[#ffb3aa]">{formError}</p>}{conflict && draft && <button type="button" onClick={() => void openDraft(draft.id)} className="text-xs font-semibold text-[#ffb03f] underline">Recarregar revisão atual</button>}</div>}<div className="flex flex-wrap justify-end gap-2 border-t border-white/10 px-4 py-3">{draft && <button type="button" onClick={() => setDeleteOpen(true)} disabled={busy || detailLoading} className="mr-auto inline-flex items-center gap-1 rounded-lg border border-[#ff9186]/30 px-3 py-2 text-xs text-[#ffb3aa] disabled:opacity-40"><Trash2 className="size-3.5" />Excluir</button>}<button type="button" onClick={closeForm} disabled={busy} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7] disabled:opacity-40">Cancelar</button><button type="button" onClick={() => void save()} disabled={busy || detailLoading || detailFailed} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] disabled:opacity-40">{busy ? "Salvando..." : "Salvar rascunho"}</button></div></DialogContent></Dialog>
    <Dialog open={discardOpen} onOpenChange={setDiscardOpen}><DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]"><DialogTitle>Descartar alterações?</DialogTitle><DialogDescription className="text-sm text-[#b9b6b1]">Os campos modificados neste rascunho não foram salvos.</DialogDescription><div className="flex justify-end gap-2"><button type="button" onClick={() => setDiscardOpen(false)} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7]">Voltar</button><button type="button" onClick={() => { setDiscardOpen(false); setOpen(false); }} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326]">Descartar</button></div></DialogContent></Dialog>
    <Dialog open={deleteOpen} onOpenChange={(next) => { if (!next && !busy) setDeleteOpen(false); }}><DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]"><DialogTitle>Excluir rascunho?</DialogTitle><DialogDescription className="text-sm text-[#b9b6b1]">{draft?.name} será removido do Portal. A configuração local observada não será alterada.</DialogDescription><div className="flex justify-end gap-2"><button type="button" onClick={() => setDeleteOpen(false)} disabled={busy} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-[#d2cec7]">Cancelar</button><button type="button" onClick={() => void remove()} disabled={busy} className="rounded-lg bg-[#ff9186] px-3 py-2 text-xs font-semibold text-[#2a1d1d] disabled:opacity-40">{busy ? "Excluindo..." : "Excluir rascunho"}</button></div></DialogContent></Dialog>
  </main>;
}
