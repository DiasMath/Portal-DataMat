"use client";

import { useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

type ManifestItem = { kind: "tenant" | "source" | "job" | "mapping"; name: string; config: Record<string, unknown> };
type Manifest = { tenantId: string; items: ManifestItem[]; counts?: Record<string, number>; gaps?: Array<{ kind?: string; name?: string; field?: string; reason?: string }>; sourceDigest?: string };
type ImportResult = { created: number; skipped: number; dryRun: boolean; items: Array<{ id: string; kind: string; name: string; action: string }> };
const maxBytes = 256 * 1024;
const kinds = ["tenant", "source", "job", "mapping"];

function parseManifest(value: unknown, tenantId: string): Manifest {
  if (!value || typeof value !== "object") throw new Error("Arquivo JSON inválido.");
  const manifest = value as Manifest;
  if (manifest.tenantId !== tenantId) throw new Error(`O manifesto não pertence ao cliente selecionado (${tenantId}).`);
  if (!Array.isArray(manifest.items) || manifest.items.length < 1 || manifest.items.length > 100 || manifest.items.some((item) => !item || !kinds.includes(item.kind) || typeof item.name !== "string" || !item.config || typeof item.config !== "object" || Array.isArray(item.config))) throw new Error("O manifesto deve conter de 1 a 100 rascunhos válidos.");
  if (manifest.gaps !== undefined && !Array.isArray(manifest.gaps)) throw new Error("Lista de lacunas inválida.");
  return manifest;
}

export function PipelinesManifestImport({ tenantId, onImported }: { tenantId: string; onImported: () => void }) {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const fileVersion = useRef(0);
  const selectFile = async (file: File | undefined) => {
    const version = ++fileVersion.current;
    setManifest(null); setPreview(null); setResult(null); setError(null); setFileName(file?.name ?? "");
    setConfirmOpen(false);
    if (!file) return;
    try {
      if (file.size > maxBytes) throw new Error("O manifesto excede 256 KiB.");
      const contents = await file.text();
      if (new TextEncoder().encode(contents).length > maxBytes) throw new Error("O manifesto excede 256 KiB.");
      const parsed = parseManifest(JSON.parse(contents), tenantId);
      if (fileVersion.current === version) setManifest(parsed);
    } catch (cause) { if (fileVersion.current === version) setError(cause instanceof Error ? cause.message : "Não foi possível ler o manifesto."); }
  };
  const submit = async (dryRun: boolean) => {
    if (!manifest || busy || manifest.tenantId !== tenantId || (!dryRun && !preview)) return;
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/pipelines/config-drafts/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tenantId, dryRun, items: manifest.items }) });
      const payload: ImportResult & { error?: string } = await response.json().catch(() => ({} as ImportResult));
      if (!response.ok || payload.dryRun !== dryRun || !Number.isSafeInteger(payload.created) || !Number.isSafeInteger(payload.skipped)) throw new Error(payload.error || `Falha na importação (HTTP ${response.status}).`);
      if (dryRun) setPreview(payload);
      else { setResult(payload); setConfirmOpen(false); setPreview(null); onImported(); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao processar o manifesto."); }
    finally { setBusy(false); }
  };
  if (tenantId !== "LOJAJUNTOS") return null;
  const counts = manifest ? kinds.map((kind) => `${manifest.items.filter((item) => item.kind === kind).length} ${kind}`).join(" · ") : "";
  return <div className="mt-3 border-t border-white/10 pt-3 text-xs">
    <label className="block font-semibold text-[#f5f0e7]">Preencher rascunhos a partir de um manifesto JSON <input type="file" accept=".json,application/json" disabled={busy} onChange={(event) => void selectFile(event.target.files?.[0])} className="mt-1 block w-full text-xs font-normal text-[#b9b6b1] file:mr-3 file:rounded-lg file:border-0 file:bg-[#ffb03f]/15 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[#ffb03f] disabled:opacity-40" /></label>
    <p className="mt-1 text-[#92918f]">Somente aliases e metadados. Nenhuma carga será executada nem arquivo local alterado.</p>
    {manifest && <div className="mt-2 space-y-1 text-[#d2cec7]"><p>{fileName} · {counts}</p><p className="text-[#ffcb7f]">{manifest.gaps?.length ?? 0} lacunas identificadas no manifesto; revise aliases e opções antes de usar.</p></div>}
    {preview && <p role="status" className="mt-2 text-[#a7dbb9]">Prévia concluída: {preview.created} novos e {preview.skipped} já importados. Nada foi salvo nesta etapa.</p>}
    {result && <p role="status" className="mt-2 text-[#a7dbb9]">Importação concluída: {result.created} rascunhos criados e {result.skipped} já existentes.</p>}
    {error && <p role="alert" className="mt-2 text-[#ffb3aa]">{error}</p>}
    <div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={!manifest || busy} onClick={() => void submit(true)} className="rounded-lg border border-[#ffb03f]/40 px-3 py-1.5 font-semibold text-[#ffb03f] disabled:opacity-40">{busy ? "Processando..." : "Verificar importação"}</button><button type="button" disabled={!preview || busy} onClick={() => setConfirmOpen(true)} className="rounded-lg bg-[#ffb03f] px-3 py-1.5 font-semibold text-[#242326] disabled:opacity-40">Importar rascunhos</button></div>
    <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}><DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]"><DialogTitle>Importar rascunhos de LOJAJUNTOS?</DialogTitle><DialogDescription className="text-sm text-[#b9b6b1]">A prévia encontrou {preview?.created ?? 0} novos e {preview?.skipped ?? 0} existentes. A importação salva metadados no Portal; não altera a configuração local nem executa jobs.</DialogDescription><div className="flex justify-end gap-2"><button type="button" onClick={() => setConfirmOpen(false)} disabled={busy} className="rounded-lg border border-white/15 px-3 py-2 text-xs">Cancelar</button><button type="button" onClick={() => void submit(false)} disabled={busy} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] disabled:opacity-40">{busy ? "Importando..." : "Confirmar importação"}</button></div></DialogContent></Dialog>
  </div>;
}
