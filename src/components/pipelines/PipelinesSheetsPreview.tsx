"use client";

import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

type Capability = { enabled: boolean; sourceNames: string[]; maxRows: number };
type Result = {
  status: "ok";
  sourceName: string;
  sourceType: "google_sheets";
  columns: Array<{ name: string; dtype: string }>;
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated: boolean;
  timingsMs?: { total?: number; fetch?: number; mapping?: number };
  sourcePrevalidation?: { state: "observed" | "unverified"; sourceFields: string[]; missingSource: string[]; nullableTargets: string[] };
};
type Selection = { tenantId: string; source: string; rows: number };
type Scoped<T> = { selection: Selection; value: T };

function matches(a: Selection, b: Selection): boolean {
  return a.tenantId === b.tenantId && a.source === b.source && a.rows === b.rows;
}

function cell(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function PipelinesSheetsPreview({ tenantId, compact = false, onObserved }: { tenantId: string; compact?: boolean; onObserved?: () => void }) {
  return <SheetsPreviewForTenant key={tenantId} tenantId={tenantId} compact={compact} onObserved={onObserved} />;
}

function SheetsPreviewForTenant({ tenantId, compact, onObserved }: { tenantId: string; compact: boolean; onObserved?: () => void }) {
  const [capabilityState, setCapability] = useState<{ tenantId: string; value: Capability } | null>(null);
  const [source, setSource] = useState("");
  const [rows, setRows] = useState(5);
  const [confirm, setConfirm] = useState<Selection | null>(null);
  const [busy, setBusy] = useState<Selection | null>(null);
  const [issue, setIssue] = useState<Scoped<string> | null>(null);
  const [result, setResult] = useState<Scoped<Result> | null>(null);
  const requestId = useRef(0);
  const previewController = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!tenantId || tenantId === "DEMO_ISOLADA") return;
    const controller = new AbortController();
    async function check() {
      try {
        const response = await fetch(`/api/pipelines/local-sheets-preview?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        const payload: Partial<Capability> = await response.json().catch(() => ({}));
        if (!controller.signal.aborted) setCapability({ tenantId, value: { enabled: response.ok && payload.enabled === true, sourceNames: Array.isArray(payload.sourceNames) ? payload.sourceNames : [], maxRows: typeof payload.maxRows === "number" && payload.maxRows >= 1 ? Math.min(Math.floor(payload.maxRows), 20) : 20 } });
      } catch { if (!controller.signal.aborted) setCapability({ tenantId, value: { enabled: false, sourceNames: [], maxRows: 20 } }); }
    }
    void check();
    return () => { controller.abort(); previewController.current?.abort(); requestId.current += 1; };
  }, [tenantId]);

  const selection = { tenantId, source, rows };
  const capability = capabilityState?.tenantId === tenantId ? capabilityState.value : null;
  const isBusy = busy !== null && matches(busy, selection);
  const confirming = confirm !== null && matches(confirm, selection);
  const visibleIssue = issue && matches(issue.selection, selection) ? issue.value : null;
  const visibleResult = result && matches(result.selection, selection) && capability?.sourceNames.includes(source) ? result.value : null;

  function invalidate() {
    previewController.current?.abort();
    requestId.current += 1;
    setBusy(null); setConfirm(null); setIssue(null); setResult(null);
  }

  async function preview() {
    if (!confirming || !capability?.enabled || !capability.sourceNames.includes(source) || rows < 1 || rows > capability.maxRows || isBusy) return;
    const requested = { ...selection };
    const id = ++requestId.current;
    const controller = new AbortController();
    previewController.current?.abort();
    previewController.current = controller;
    setConfirm(null); setBusy(requested); setIssue(null); setResult(null);
    try {
      const response = await fetch("/api/pipelines/local-sheets-preview", { method: "POST", cache: "no-store", signal: controller.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tenantId: requested.tenantId, sourceName: requested.source, rows: requested.rows }) });
      const payload: Result & { error?: string } = await response.json().catch(() => ({} as Result));
      if (!response.ok || payload.status !== "ok" || payload.sourceName !== requested.source || payload.sourceType !== "google_sheets" || !Array.isArray(payload.columns) || !Array.isArray(payload.rows)) throw new Error(payload.error ?? `Amostra indisponível (HTTP ${response.status}).`);
      if (!controller.signal.aborted && id === requestId.current) {
        setResult({ selection: requested, value: payload });
        onObserved?.();
      }
    } catch (cause) { if (!controller.signal.aborted && id === requestId.current) setIssue({ selection: requested, value: cause instanceof Error ? cause.message : "Falha ao ler a planilha." }); }
    finally { if (id === requestId.current) { previewController.current = null; setBusy(null); } }
  }

  const enabled = capability?.enabled === true && capability.sourceNames.length > 0;
  const rowOptions = [5, 10, 20].filter((count) => count <= (capability?.maxRows ?? 20));
  return <section aria-label="Amostra local do Google Sheets" className={`mt-4 rounded-xl border border-white/10 bg-[#202126] ${compact ? "p-3" : "p-4"}`}>
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-sm font-semibold text-[#f5f0e7]">Google Sheets · amostra local</h2><p className="mt-1 text-xs text-[#b9b6b1]">Lê até 20 linhas da fonte autorizada e usa o job e mapping locais associados para mostrar o DataFrame nesta sessão. Não executa ETL nem grava células, STG ou DW.</p></div><span className="rounded-full border border-[#8cd7ae]/30 px-2 py-0.5 text-[.6875rem] text-[#a7dbb9]">Somente leitura</span></div>
    {!enabled ? <p role="status" className="mt-3 text-xs text-[#92918f]">{capability ? "Nenhuma fonte Sheets habilitada para este cliente neste Portal local." : "Verificando fontes locais autorizadas..."}</p> : <>
      <div className={`mt-4 grid gap-3 ${compact ? "" : "sm:grid-cols-[minmax(0,1fr)_9rem_auto]"}`}><label className="text-xs text-[#b9b6b1]">Fonte autorizada<select value={source} onChange={(event) => { invalidate(); setSource(event.target.value); }} disabled={isBusy} className="mt-1 block w-full rounded-lg border border-white/15 bg-[#17181c] px-3 py-2 text-sm text-[#f5f0e7] disabled:opacity-40"><option value="">Selecione...</option>{capability?.sourceNames.map((name) => <option key={name} value={name}>{name}</option>)}</select></label><label className="text-xs text-[#b9b6b1]">Linhas da amostra<select value={rows} onChange={(event) => { invalidate(); setRows(Number(event.target.value)); }} disabled={isBusy} className="mt-1 block w-full rounded-lg border border-white/15 bg-[#17181c] px-3 py-2 text-sm text-[#f5f0e7] disabled:opacity-40">{rowOptions.map((count) => <option key={count} value={count}>{count}</option>)}</select></label><button type="button" onClick={() => setConfirm({ ...selection })} disabled={!source || isBusy || !rowOptions.includes(rows)} className="self-end rounded-lg bg-[#ffb03f] px-3 py-2.5 text-xs font-semibold text-[#242326] disabled:opacity-40">{isBusy ? "Lendo..." : "Ver DataFrame"}</button></div>
      <p className="mt-2 text-[.6875rem] text-[#92918f]">ID da planilha, aba, faixa e credencial permanecem na configuração local autorizada.</p>
      {visibleIssue && <p role="alert" className="mt-3 rounded-lg border border-[#ff9186]/30 bg-[#ff9186]/[.05] p-3 text-xs text-[#ffb3aa]">{visibleIssue}</p>}
      {visibleResult && <div role="status" className="mt-4 rounded-lg border border-[#8cd7ae]/25 bg-[#8cd7ae]/[.04] p-3 text-xs">
        <p className="font-semibold text-[#b8e8cc]">Amostra lida · {visibleResult.rowCount} {visibleResult.rowCount === 1 ? "linha" : "linhas"} · {visibleResult.columns.length} colunas</p>
        <p className="mt-1 text-[#b9b6b1]">Cabeçalho e campos observados nesta amostra; isso não confirma toda a planilha.{visibleResult.timingsMs?.total != null ? ` · ${(visibleResult.timingsMs.total / 1000).toFixed(2)} s` : ""}</p>
        {visibleResult.truncated && <p className="mt-1 text-[#ffcb7f]">Limite de linhas atingido. Há possibilidade de mais registros.</p>}
        {visibleResult.sourcePrevalidation?.state === "observed" && visibleResult.sourcePrevalidation.missingSource.length === 0 && <p className="mt-1 text-[#b8e8cc]">Todos os campos do mapping local foram observados nesta amostra.</p>}
        {visibleResult.sourcePrevalidation?.missingSource.length ? <p className="mt-1 text-[#ffcb7f]">Campos não observados: {visibleResult.sourcePrevalidation.missingSource.join(", ")}.</p> : null}
        {visibleResult.sourcePrevalidation?.nullableTargets.length ? <p className="mt-1 text-[#b9b6b1]">Colunas que podem ficar vazias: {visibleResult.sourcePrevalidation.nullableTargets.join(", ")}</p> : null}
        <div className="mt-3 max-h-80 max-w-full overflow-auto rounded-lg border border-white/10 bg-[#19191d]"><table className="min-w-max text-left"><thead className="sticky top-0 bg-[#292a30]"><tr>{visibleResult.columns.map((column) => <th key={column.name} scope="col" title={column.dtype} className="max-w-48 px-3 py-2 font-semibold text-[#f5f0e7]">{column.name}</th>)}</tr></thead><tbody>{visibleResult.rows.map((row, index) => <tr key={index} className="border-t border-white/10">{visibleResult.columns.map((column) => <td key={column.name} title={cell(row[column.name])} className="max-w-48 truncate px-3 py-2 text-[#d2cec7]">{cell(row[column.name])}</td>)}</tr>)}</tbody></table></div>
      </div>}
    </>}
    <Dialog open={confirming} onOpenChange={(open) => { if (!open) setConfirm(null); }}><DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]"><DialogTitle>Ler amostra da planilha?</DialogTitle><DialogDescription className="text-sm text-[#b9b6b1]">Ler até {rows} linhas de “{source}” com a credencial já configurada na máquina local? As células aparecerão somente nesta tela; nenhuma tabela STG/DW será alterada.</DialogDescription><div className="flex justify-end gap-2"><button type="button" onClick={() => setConfirm(null)} className="rounded-lg border border-white/15 px-3 py-2 text-xs">Cancelar</button><button type="button" onClick={() => void preview()} disabled={!enabled || !source || isBusy || !rowOptions.includes(rows)} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] disabled:opacity-40">Confirmar leitura</button></div></DialogContent></Dialog>
  </section>;
}
