"use client";

import { useEffect, useRef, useState } from "react";

type Observation = { sourceName: string; capturedAt: string; fields: string[]; mappingState: "observed" | "unverified"; missingSource: string[]; complete: false };

export function PipelinesSheetsSourceReview({ tenantId, name, config }: { tenantId: string; name: string; config: Record<string, unknown> }) {
  const [capability, setCapability] = useState<{ enabled: boolean; sourceNames: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Observation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const type = config.type;
  const signature = `${tenantId}\0${name}\0${JSON.stringify(config)}`;
  const latestSignature = useRef(signature);
  latestSignature.current = signature;

  useEffect(() => { setResult(null); setError(null); }, [signature]);
  useEffect(() => {
    if (type !== "google_sheets") return;
    const controller = new AbortController();
    void fetch(`/api/pipelines/local-sheets-source?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response): Promise<{ enabled?: boolean; sourceNames?: string[] }> => response.ok ? response.json() : {})
      .then((data) => { if (!controller.signal.aborted) setCapability({ enabled: data.enabled === true, sourceNames: Array.isArray(data.sourceNames) ? data.sourceNames : [] }); })
      .catch(() => { if (!controller.signal.aborted) setCapability({ enabled: false, sourceNames: [] }); });
    return () => controller.abort();
  }, [tenantId, type]);

  if (type !== "google_sheets") return null;
  const available = capability?.enabled && capability.sourceNames.includes(name.trim());
  async function inspect() {
    if (!available || busy) return;
    const requested = signature;
    setBusy(true); setError(null); setResult(null);
    try {
      const response = await fetch("/api/pipelines/local-sheets-source", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, sourceName: name.trim() }) });
      const payload: Observation & { error?: string } = await response.json();
      if (!response.ok || !Array.isArray(payload.fields) || !Array.isArray(payload.missingSource)) throw new Error(payload.error ?? "Cabeçalho indisponível.");
      if (requested === latestSignature.current) setResult(payload);
    } catch (cause) { if (requested === latestSignature.current) setError(cause instanceof Error ? cause.message : "Cabeçalho indisponível."); }
    finally { setBusy(false); }
  }

  return <section aria-label="Cabeçalho da origem Google Sheets" className="rounded-lg border border-white/10 bg-[#19191d] p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-[#f5f0e7]">Cabeçalho da planilha</h3>
      <button type="button" onClick={() => void inspect()} disabled={!available || busy}
        className="rounded-lg border border-[#ffb03f]/40 px-2 py-1 text-[#ffcb7f] disabled:opacity-40">{busy ? "Lendo cabeçalho..." : "Ler cabeçalho"}</button></div>
    {!capability ? <p role="status" className="mt-2 text-[#92918f]">Verificando leitor local...</p>
      : !capability.enabled ? <p className="mt-2 text-[#92918f]">Leitor local de planilhas indisponível.</p>
      : !available ? <p className="mt-2 text-[#92918f]">Esta fonte não está autorizada para leitura local da planilha.</p>
      : <p className="mt-2 text-[#92918f]">Observa a fonte local autorizada com este nome. Consulta apenas a primeira linha da planilha; não valida alterações deste rascunho, executa o job ou grava dados.</p>}
    {error && <p role="alert" className="mt-2 text-[#ffb3aa]">{error}</p>}
    {result && <div className="mt-2 text-[#d2cec7]"><p>{result.fields.length} campos observados em {result.sourceName}</p>
      <ul className="mt-1 max-h-28 space-y-0.5 overflow-y-auto">{result.fields.map((field) => <li key={field}>{field}</li>)}</ul>
      {result.missingSource.length > 0 && <p className="mt-1 text-[#ffcb7f]">Campos do mapping local observado não encontrados no cabeçalho: {result.missingSource.join(", ")}.</p>}
      {result.mappingState === "observed" && result.missingSource.length === 0 && <p className="mt-1 text-[#b8e8cc]">Todos os campos do mapping local foram observados neste cabeçalho.</p>}
      {result.mappingState === "unverified" && <p className="mt-1 text-[#92918f]">Nenhum mapping local foi confirmado para esta leitura.</p>}
      <p className="mt-1 text-[#92918f]">A leitura do cabeçalho não comprova os valores nas linhas seguintes.</p></div>}
  </section>;
}
