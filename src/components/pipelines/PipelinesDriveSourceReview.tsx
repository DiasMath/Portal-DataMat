"use client";

import { useEffect, useRef, useState } from "react";

type Observation = {
  schemaVersion: 1;
  tenantId: string;
  sourceName: string;
  sourceType: "google_drive";
  evidence: "drive_header";
  capturedAt: string;
  fields: string[];
  complete: false;
};

type Capability = { signature: string; enabled: boolean; sourceNames: string[] };
const aliasPattern = /^[\p{L}\p{N} _.-]{1,100}$/u;

export function PipelinesDriveSourceReview({ tenantId, name, config, onObserved }: { tenantId: string; name: string; config: Record<string, unknown>; onObserved?: () => void }) {
  const [capability, setCapability] = useState<Capability | null>(null);
  const [busySignature, setBusySignature] = useState<string | null>(null);
  const [result, setResult] = useState<{ signature: string; value: Observation } | null>(null);
  const [error, setError] = useState<{ signature: string; value: string } | null>(null);
  const type = config.type;
  const signature = JSON.stringify({ tenantId, name, config });
  const latestSignature = useRef(signature);
  const requestId = useRef(0);
  const postController = useRef<AbortController | null>(null);
  latestSignature.current = signature;
  const nameReady = aliasPattern.test(name.trim());
  const checked = capability?.signature === signature;
  const enabled = checked && capability.enabled;
  const allowed = enabled && capability.sourceNames.includes(name.trim());
  const busy = busySignature === signature;
  const canInspect = nameReady && allowed && !busy;
  const visibleResult = result?.signature === signature ? result.value : null;
  const visibleError = error?.signature === signature ? error.value : null;

  useEffect(() => { setResult(null); setError(null); }, [signature]);
  useEffect(() => () => { postController.current?.abort(); requestId.current += 1; }, [signature]);
  useEffect(() => {
    if (type !== "google_drive" || !nameReady) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch(`/api/pipelines/local-drive-source?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal })
        .then(async (response): Promise<{ enabled?: boolean; sourceNames?: string[] }> => response.ok ? response.json() : {})
        .then((data) => { if (!controller.signal.aborted) setCapability({ signature, enabled: data.enabled === true, sourceNames: Array.isArray(data.sourceNames) ? data.sourceNames.filter((item): item is string => typeof item === "string") : [] }); })
        .catch(() => { if (!controller.signal.aborted) setCapability({ signature, enabled: false, sourceNames: [] }); });
    }, 200);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [signature, tenantId, type, nameReady]);

  if (type !== "google_drive") return null;

  async function inspect() {
    if (!canInspect) return;
    const requested = signature;
    const id = ++requestId.current;
    const controller = new AbortController();
    postController.current?.abort();
    postController.current = controller;
    setBusySignature(requested); setError(null); setResult(null);
    try {
      const response = await fetch("/api/pipelines/local-drive-source", {
        method: "POST", cache: "no-store", signal: controller.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, sourceName: name.trim() }),
      });
      const payload: Partial<Observation> & { error?: string } = await response.json().catch(() => ({}));
      if (!response.ok || payload.schemaVersion !== 1 || payload.tenantId !== tenantId || payload.sourceName !== name.trim() || payload.sourceType !== "google_drive" || payload.evidence !== "drive_header" || payload.complete !== false || typeof payload.capturedAt !== "string" || !Array.isArray(payload.fields) || !payload.fields.every((field) => typeof field === "string")) {
        throw new Error(payload.error ?? "Não foi possível ler o cabeçalho da planilha.");
      }
      if (!controller.signal.aborted && id === requestId.current && requested === latestSignature.current) {
        setResult({ signature: requested, value: payload as Observation });
        onObserved?.();
      }
    } catch (cause) {
      if (!controller.signal.aborted && id === requestId.current && requested === latestSignature.current) {
        setError({ signature: requested, value: cause instanceof Error ? cause.message : "Não foi possível ler o cabeçalho da planilha." });
      }
    } finally {
      if (id === requestId.current) { postController.current = null; setBusySignature(null); }
    }
  }

  return <section aria-label="Cabeçalho da origem Google Drive" className="rounded-lg border border-white/10 bg-[#19191d] p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold text-[#f5f0e7]">Planilha Google no Drive</h3><p className="mt-1 text-[#92918f]">{visibleResult ? "Campos observados parcialmente" : "Campos ainda não verificados"}</p></div>
      <button type="button" onClick={() => void inspect()} disabled={!canInspect} className="rounded-lg border border-[#ffb03f]/40 px-2 py-1 text-[#ffcb7f] disabled:opacity-40">{busy ? "Lendo cabeçalho..." : "Ler cabeçalho"}</button></div>
    {!nameReady ? <p className="mt-2 text-[#92918f]">Informe o nome da fonte com até 100 caracteres: letras, números, espaço, _, ponto ou hífen.</p>
      : !checked ? <p role="status" className="mt-2 text-[#92918f]">Verificando leitor local para esta seleção...</p>
      : !enabled ? <p className="mt-2 text-[#92918f]">Leitor local do Google Drive indisponível para este cliente.</p>
      : !allowed ? <p className="mt-2 text-[#92918f]">Esta fonte não está autorizada como planilha Google nativa para leitura local. Arquivos binários não são lidos por este recurso.</p>
      : <p className="mt-2 text-[#92918f]">Lê somente o cabeçalho da planilha autorizada no servidor. A leitura usa a configuração local, sem testar alterações ainda não salvas neste formulário.</p>}
    {visibleError && <p role="alert" className="mt-2 text-[#ffb3aa]">{visibleError}</p>}
    {visibleResult && <div role="status" className="mt-3 space-y-2 text-[#d2cec7]"><p><strong className="text-[#b8e8cc]">{visibleResult.fields.length} campos observados</strong> em {visibleResult.sourceName} · {new Date(visibleResult.capturedAt).toLocaleString("pt-BR")}</p>
      <ul className="max-h-32 space-y-0.5 overflow-y-auto rounded-lg border border-white/10 p-2">{visibleResult.fields.map((field, index) => <li key={`${field}-${index}`} className="break-words font-mono">{field}</li>)}</ul>
      <p className="text-[#92918f]">A observação é temporária. A revisão geral só é atualizada se esta fonte corresponder exatamente a um rascunho salvo. Não lê linhas de dados, valida STG ou executa o job.</p></div>}
  </section>;
}
