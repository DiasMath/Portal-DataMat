"use client";

import { useEffect, useRef, useState } from "react";

type Observation = { sourceName: string; capturedAt: string; fields: string[]; evidence: "file_header"; complete: false };
const aliasPattern = /^[\p{L}\p{N} _.-]{1,100}$/u;

export function PipelinesFileSourceReview({ tenantId, name, config, onObserved }: { tenantId: string; name: string; config: Record<string, unknown>; onObserved?: () => void }) {
  const [capability, setCapability] = useState<{ signature: string; enabled: boolean } | null>(null);
  const [busySignature, setBusySignature] = useState<string | null>(null);
  const [result, setResult] = useState<{ signature: string; value: Observation } | null>(null);
  const [error, setError] = useState<{ signature: string; value: string } | null>(null);
  const type = config.type;
  const connectionRef = String(config.connectionRef ?? "");
  const objectRef = String(config.objectRef ?? "");
  const fileRef = String(config.fileRef ?? "");
  const signature = JSON.stringify({ tenantId, name, config });
  const latestSignature = useRef(signature);
  const requestId = useRef(0);
  const postController = useRef<AbortController | null>(null);
  latestSignature.current = signature;
  const fieldsReady = [name.trim(), connectionRef.trim(), objectRef.trim(), fileRef.trim()].every((value) => aliasPattern.test(value));
  const checked = capability?.signature === signature;
  const enabled = checked && capability?.enabled === true;
  const busy = busySignature === signature;
  const canInspect = enabled && fieldsReady && !busy;
  const visibleResult = result?.signature === signature ? result.value : null;
  const visibleError = error?.signature === signature ? error.value : null;

  useEffect(() => { setResult(null); setError(null); }, [signature]);
  useEffect(() => () => { postController.current?.abort(); requestId.current += 1; }, [signature]);
  useEffect(() => {
    if (type !== "file" || !fieldsReady) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch(`/api/pipelines/local-file-source?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal })
        .then(async (response) => response.ok ? response.json() as Promise<{ enabled?: boolean }> : { enabled: false })
        .then((data) => { if (!controller.signal.aborted) setCapability({ signature, enabled: data.enabled === true }); })
        .catch(() => { if (!controller.signal.aborted) setCapability({ signature, enabled: false }); });
    }, 200);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [signature, tenantId, type, fieldsReady]);

  if (type !== "file") return null;
  async function inspect() {
    if (!canInspect) return;
    const requested = signature;
    const id = ++requestId.current;
    const controller = new AbortController();
    postController.current?.abort();
    postController.current = controller;
    setBusySignature(requested); setError(null); setResult(null);
    try {
      const response = await fetch("/api/pipelines/local-file-source", { method: "POST", cache: "no-store", signal: controller.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, kind: "source", name: name.trim(), config }) });
      const payload: { observation?: Observation; error?: string } = await response.json().catch(() => ({}));
      if (!response.ok || !payload.observation || !Array.isArray(payload.observation.fields) || payload.observation.evidence !== "file_header") throw new Error(payload.error ?? "Cabeçalho indisponível.");
      if (!controller.signal.aborted && id === requestId.current && requested === latestSignature.current) { setResult({ signature: requested, value: payload.observation }); onObserved?.(); }
    } catch (cause) { if (!controller.signal.aborted && id === requestId.current && requested === latestSignature.current) setError({ signature: requested, value: cause instanceof Error ? cause.message : "Cabeçalho indisponível." }); }
    finally { if (id === requestId.current) { postController.current = null; setBusySignature(null); } }
  }

  return <section aria-label="Cabeçalho da origem arquivo" className="rounded-lg border border-white/10 bg-[#19191d] p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold text-[#f5f0e7]">Cabeçalho CSV/TXT</h3><p className="mt-1 text-[#92918f]">{visibleResult ? "Campos observados parcialmente" : "Campos ainda não verificados"}</p></div>
      <button type="button" onClick={() => void inspect()} disabled={!canInspect}
        className="rounded-lg border border-[#ffb03f]/40 px-2 py-1 text-[#ffcb7f] disabled:opacity-40">{busy ? "Lendo cabeçalho..." : "Ler cabeçalho"}</button></div>
    {!fieldsReady ? <p className="mt-2 text-[#92918f]">Informe nome da fonte, aliases da conexão e do objeto, e alias do arquivo em Configurações avançadas. Use até 100 caracteres: letras, números, espaço, _, ponto ou hífen.</p>
      : !checked ? <p role="status" className="mt-2 text-[#92918f]">Verificando leitor local para esta seleção...</p>
      : !enabled ? <p className="mt-2 text-[#92918f]">Leitor local indisponível para este cliente.</p>
      : <p className="mt-2 text-[#92918f]">O leitor está disponível; a autorização desta fonte será confirmada ao ler. Consulta apenas o cabeçalho, sem registros nem salvar o rascunho.</p>}
    {visibleError && <p role="alert" className="mt-2 text-[#ffb3aa]">{visibleError}</p>}
    {visibleResult && <div role="status" className="mt-3 space-y-2 text-[#d2cec7]"><p><strong className="text-[#b8e8cc]">{visibleResult.fields.length} campos observados</strong> em {visibleResult.sourceName} · {new Date(visibleResult.capturedAt).toLocaleString("pt-BR")}</p>
      <ul className="max-h-32 space-y-0.5 overflow-y-auto rounded-lg border border-white/10 p-2">{visibleResult.fields.map((field) => <li key={field} className="break-words font-mono">{field}</li>)}</ul>
      <p className="text-[#92918f]">A observação é temporária e atualiza a revisão geral se houver uma fonte salva correspondente. O cabeçalho não comprova valores nas linhas, campos STG nem a execução do job.</p></div>}
  </section>;
}
