"use client";

import { useEffect, useRef, useState } from "react";

type Observation = { sourceName: string; capturedAt: string; fields: string[]; complete: false };

export function PipelinesFileSourceReview({ tenantId, name, config }: { tenantId: string; name: string; config: Record<string, unknown> }) {
  const [enabled, setEnabled] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Observation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const type = config.type;
  const fileRef = String(config.fileRef ?? "");
  const signature = JSON.stringify({ tenantId, name, config });
  const latestSignature = useRef(signature);
  latestSignature.current = signature;

  useEffect(() => { setResult(null); setError(null); }, [signature]);
  useEffect(() => {
    if (type !== "file") return;
    const controller = new AbortController();
    void fetch(`/api/pipelines/local-file-source?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() as Promise<{ enabled?: boolean }> : { enabled: false })
      .then((data) => { if (!controller.signal.aborted) { setEnabled(data.enabled === true); setChecked(true); } })
      .catch(() => { if (!controller.signal.aborted) setChecked(true); });
    return () => controller.abort();
  }, [tenantId, type]);

  if (type !== "file") return null;
  async function inspect() {
    if (!enabled || busy) return;
    const requested = signature;
    setBusy(true); setError(null); setResult(null);
    try {
      const response = await fetch("/api/pipelines/local-file-source", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, kind: "source", name: name.trim(), config }) });
      const payload: { observation?: Observation; error?: string } = await response.json();
      if (!response.ok || !payload.observation || !Array.isArray(payload.observation.fields)) throw new Error(payload.error ?? "Cabeçalho indisponível.");
      if (requested === latestSignature.current) setResult(payload.observation);
    } catch (cause) { if (requested === latestSignature.current) setError(cause instanceof Error ? cause.message : "Cabeçalho indisponível."); }
    finally { setBusy(false); }
  }

  return <section aria-label="Cabeçalho da origem arquivo" className="rounded-lg border border-white/10 bg-[#19191d] p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-[#f5f0e7]">Cabeçalho do arquivo</h3>
      <button type="button" onClick={() => void inspect()} disabled={!enabled || busy || !name.trim() || !fileRef}
        className="rounded-lg border border-[#ffb03f]/40 px-2 py-1 text-[#ffcb7f] disabled:opacity-40">{busy ? "Lendo cabeçalho..." : "Ler cabeçalho"}</button></div>
    {!checked ? <p role="status" className="mt-2 text-[#92918f]">Verificando leitor local...</p>
      : !enabled ? <p className="mt-2 text-[#92918f]">Leitor local indisponível. A fonte precisa estar na lista de arquivos autorizados deste cliente.</p>
      : !fileRef ? <p className="mt-2 text-[#92918f]">Informe o alias do arquivo em Configurações avançadas para observar os campos.</p>
      : <p className="mt-2 text-[#92918f]">Lê apenas a primeira linha do CSV/TXT autorizado, sem consultar registros ou salvar o rascunho.</p>}
    {error && <p role="alert" className="mt-2 text-[#ffb3aa]">{error}</p>}
    {result && <div className="mt-2 text-[#d2cec7]"><p>{result.fields.length} campos observados em {result.sourceName}</p>
      <ul className="mt-1 max-h-28 space-y-0.5 overflow-y-auto">{result.fields.map((field) => <li key={field}>{field}</li>)}</ul>
      <p className="mt-1 text-[#92918f]">O cabeçalho não comprova que todas as linhas possuem esses valores.</p></div>}
  </section>;
}
