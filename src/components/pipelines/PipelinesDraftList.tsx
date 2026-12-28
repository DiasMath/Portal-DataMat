"use client";

import { useMemo, useState } from "react";
import { ArrowRight, FilePenLine, Search } from "lucide-react";
import { DraftValidationDetails, type DraftValidationItem } from "./PipelinesDraftValidation";

type Kind = "tenant" | "source" | "job" | "mapping";
type DraftSummary = { id: string; kind: Kind; name: string; revision: number; updatedAt: string; origin?: "imported" | "manual" };
type Validated = DraftValidationItem;

function searchKey(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();
}

function reviewFor(items: DraftValidationItem[] | undefined, id: string): Validated | undefined {
  return items?.find((item) => item.id === id);
}

export function PipelinesReviewTotals({ summary }: { summary?: { needsRuntimeReview?: number; runtimeIssues?: number } }) {
  if (!summary || !Number.isSafeInteger(summary.needsRuntimeReview) || !Number.isSafeInteger(summary.runtimeIssues) || !summary.needsRuntimeReview) return null;
  return <div role="status" className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-[#ffb03f]/25 bg-[#ffb03f]/[.06] px-3 py-2 text-xs text-[#d2cec7]"><strong className="text-[#ffcb7f]">{summary.needsRuntimeReview} rascunhos</strong><span>precisam de revisão operacional em {summary.runtimeIssues} pontos.</span><span className="text-[#aaa8a3]">Use “Só pendentes” para encontrá-los. Nenhuma carga é liberada por esta validação.</span></div>;
}

export function PipelinesRuntimeReview({ validationItems, draftId }: { validationItems?: DraftValidationItem[]; draftId: string }) {
  const item = reviewFor(validationItems, draftId);
  if (!item?.review) return <p className="rounded-lg border border-white/10 bg-[#19191d] px-3 py-2 text-xs text-[#aaa8a3]">A revisão operacional ainda não está disponível. Este rascunho não executa cargas.</p>;
  const review = item.review;
  const needsReview = review.state === "needs_runtime_review";
  return <section aria-label="Revisão operacional" className="rounded-lg border border-white/10 bg-[#19191d] px-3 py-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h3 className="font-semibold text-[#f5f0e7]">Revisão operacional</h3>
      <span className={needsReview ? "text-[#ffcb7f]" : "text-[#aaa8a3]"}>{needsReview ? `${review.issues.length} pendência${review.issues.length === 1 ? "" : "s"}` : review.state === "manual" ? "Cadastro manual" : "Somente metadados"}</span>
    </div>
    {needsReview ? <><p className="mt-1 text-[#b9b6b1]">Confira estas referências na configuração local antes de considerar o rascunho pronto.</p><ul className="mt-2 max-h-36 space-y-1 overflow-y-auto pr-1">{review.issues.map((issue, index) => <li key={`${issue.code}-${issue.field}-${index}`} className="rounded-md border border-[#ffb03f]/15 bg-[#ffb03f]/[.04] px-2 py-1.5"><span className="font-medium text-[#ffcb7f]">{issue.field}</span><span className="ml-1 text-[#d2cec7]">{issue.message}</span></li>)}</ul></> : <p className="mt-1 text-[#b9b6b1]">Validação de banco, credenciais e execução ainda é necessária.</p>}
  </section>;
}

export function PipelinesDraftList({ tenantId, kind, items, validationItems, onOpen }: { tenantId: string; kind: Kind; items: DraftSummary[]; validationItems?: DraftValidationItem[]; onOpen: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [origin, setOrigin] = useState<"all" | "imported" | "manual">("all");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const byId = useMemo(() => new Map((validationItems ?? []).map((item) => [item.id, item])), [validationItems]);
  const normalizedQuery = searchKey(query);
  const filtersActive = Boolean(normalizedQuery) || origin !== "all" || attentionOnly;
  const importedCount = items.filter((item) => item.origin === "imported").length;
  const visible = items.filter((item) => {
    if (origin !== "all" && (item.origin ?? "manual") !== origin) return false;
    if (normalizedQuery && !searchKey(item.name).includes(normalizedQuery)) return false;
    if (!attentionOnly) return true;
    const check = byId.get(item.id);
    return check?.review?.state === "needs_runtime_review" || Boolean(check?.issues.length) || check?.status === "missing_reference" || check?.status === "invalid_draft";
  });
  return <div>
    <div className="flex flex-wrap items-end gap-2 border-b border-white/10 px-4 py-3">
      <label className="min-w-[12rem] flex-1 space-y-1 text-[.6875rem] text-[#aaa8a3]"><span>Buscar {kind === "tenant" ? "clientes" : kind === "source" ? "fontes" : kind === "job" ? "jobs" : "mappings"}</span><span className="relative block"><Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#92918f]" aria-hidden="true" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nome do rascunho" className="w-full rounded-lg border border-white/15 bg-[#17181c] py-1.5 pl-8 pr-2 text-xs text-[#f5f0e7] outline-none focus:border-[#ffb03f]" /></span></label>
      <label className="space-y-1 text-[.6875rem] text-[#aaa8a3]"><span>Origem</span><select value={origin} onChange={(event) => setOrigin(event.target.value as typeof origin)} className="block rounded-lg border border-white/15 bg-[#17181c] px-2 py-1.5 text-xs text-[#f5f0e7] outline-none focus:border-[#ffb03f]"><option value="all">Todas ({items.length})</option><option value="imported">Importados ({importedCount})</option><option value="manual">Manuais ({items.length - importedCount})</option></select></label>
      <button type="button" aria-pressed={attentionOnly} disabled={!validationItems} onClick={() => setAttentionOnly((value) => !value)} className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-40 ${attentionOnly ? "border-[#ffb03f]/50 bg-[#ffb03f]/10 text-[#ffb03f]" : "border-white/15 text-[#b9b6b1] hover:text-[#f5f0e7]"}`}>Só pendentes</button>
      {filtersActive && <button type="button" onClick={() => { setQuery(""); setOrigin("all"); setAttentionOnly(false); }} className="rounded-lg px-2 py-1.5 text-xs text-[#b9b6b1] underline-offset-2 hover:text-[#f5f0e7] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ffb03f]">Limpar filtros</button>}
    </div>
    <p role="status" className="px-4 py-2 text-[.6875rem] text-[#92918f]">{visible.length} de {items.length} rascunhos em {tenantId}</p>
    {visible.length ? <ul className="max-h-[min(60vh,42rem)] min-h-24 divide-y divide-white/[.07] overflow-y-auto">{visible.map((item) => {
      const check = byId.get(item.id);
      const review = check?.review;
      return <li key={item.id}><button type="button" onClick={() => onOpen(item.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-white/[.04] focus-visible:bg-white/[.04] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#ffb03f]"><FilePenLine className="size-4 shrink-0 text-[#ffb03f]" aria-hidden="true" /><span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-x-2 gap-y-0.5"><strong className="min-w-0 truncate text-sm text-[#f5f0e7]">{item.name}</strong><span className="rounded border border-white/10 px-1.5 py-0.5 text-[.625rem] text-[#aaa8a3]">{item.origin === "imported" ? "Importado" : "Manual"}</span>{review?.state === "needs_runtime_review" && <span className="text-[.6875rem] font-medium text-[#ffcb7f]">{review.issues.length} para revisar</span>}</span><span className="mt-0.5 block text-[.6875rem] text-[#92918f]">Revisão {item.revision} · {new Date(item.updatedAt).toLocaleString("pt-BR")}</span><DraftValidationDetails item={check} /></span><ArrowRight className="size-4 shrink-0 text-[#92918f]" aria-hidden="true" /></button></li>;
    })}</ul> : <div className="px-4 py-8 text-center text-xs text-[#b9b6b1]"><p>Nenhum rascunho corresponde aos filtros.</p>{filtersActive && <button type="button" onClick={() => { setQuery(""); setOrigin("all"); setAttentionOnly(false); }} className="mt-2 font-semibold text-[#ffb03f] underline-offset-2 hover:underline">Mostrar todos os rascunhos</button>}</div>}
  </div>;
}
