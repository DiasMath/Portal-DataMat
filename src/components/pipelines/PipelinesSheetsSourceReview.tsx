"use client";

import { useEffect, useRef, useState } from "react";

type Observation = { sourceName: string; capturedAt: string; fields: string[]; mappingState: "observed" | "unverified"; missingSource: string[]; complete: false };

export function PipelinesSheetsSourceReview({ tenantId, name, config, onObserved }: { tenantId: string; name: string; config: Record<string, unknown>; onObserved?: () => void }) {
  const [capabilityState, setCapability] = useState<{ tenantId: string; enabled: boolean; sourceNames: string[] } | null>(null);
  const [busySignature, setBusySignature] = useState<string | null>(null);
  const [result, setResult] = useState<{ signature: string; value: Observation } | null>(null);
  const [error, setError] = useState<{ signature: string; value: string } | null>(null);
  const type = config.type;
  const signature = `${tenantId}\0${name}\0${JSON.stringify(config)}`;
  const latestSignature = useRef(signature);
  const requestId = useRef(0);
  const postController = useRef<AbortController | null>(null);
  latestSignature.current = signature;
  const capability = capabilityState?.tenantId === tenantId ? capabilityState : null;
  const visibleResult = result?.signature === signature ? result.value : null;
  const visibleError = error?.signature === signature ? error.value : null;
  const busy = busySignature === signature;

  useEffect(() => { setResult(null); setError(null); }, [signature]);
  useEffect(() => () => { postController.current?.abort(); requestId.current += 1; }, [signature]);
  useEffect(() => {
    if (type !== "google_sheets") return;
    const controller = new AbortController();
    void fetch(`/api/pipelines/local-sheets-source?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response): Promise<{ enabled?: boolean; sourceNames?: string[] }> => response.ok ? response.json() : {})
      .then((data) => { if (!controller.signal.aborted) setCapability({ tenantId, enabled: data.enabled === true, sourceNames: Array.isArray(data.sourceNames) ? data.sourceNames : [] }); })
      .catch(() => { if (!controller.signal.aborted) setCapability({ tenantId, enabled: false, sourceNames: [] }); });
    return () => controller.abort();
  }, [tenantId, type]);

  if (type !== "google_sheets") return null;
  const available = capability?.enabled && capability.sourceNames.includes(name.trim());
  async function inspect() {
    if (!available || busy) return;
    const requested = signature;
    const id = ++requestId.current;
    const controller = new AbortController();
    postController.current?.abort();
    postController.current = controller;
    setBusySignature(requested); setError(null); setResult(null);
    try {
      const response = await fetch("/api/pipelines/local-sheets-source", { method: "POST", cache: "no-store", signal: controller.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, sourceName: name.trim() }) });
      const payload: Observation & { error?: string } = await response.json().catch(() => ({} as Observation));
      if (!response.ok || !Array.isArray(payload.fields) || !Array.isArray(payload.missingSource)) throw new Error(payload.error ?? "Cabeçalho indisponível.");
      if (!controller.signal.aborted && id === requestId.current && requested === latestSignature.current) { setResult({ signature: requested, value: payload }); onObserved?.(); }
    } catch (cause) { if (!controller.signal.aborted && id === requestId.current && requested === latestSignature.current) setError({ signature: requested, value: cause instanceof Error ? cause.message : "Cabeçalho indisponível." }); }
    finally { if (id === requestId.current) { postController.current = null; setBusySignature(null); } }
  }

  return <section aria-label="Cabeçalho da origem Google Sheets" className="rounded-lg border border-white/10 bg-[#19191d] p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-[#f5f0e7]">Cabeçalho da planilha</h3>
      <button type="button" onClick={() => void inspect()} disabled={!available || busy}
        className="rounded-lg border border-[#ffb03f]/40 px-2 py-1 text-[#ffcb7f] disabled:opacity-40">{busy ? "Lendo cabeçalho..." : "Ler cabeçalho"}</button></div>
    {!capability ? <p role="status" className="mt-2 text-[#92918f]">Verificando leitor local...</p>
      : !capability.enabled ? <p className="mt-2 text-[#92918f]">Leitor local de planilhas indisponível.</p>
      : !available ? <p className="mt-2 text-[#92918f]">Esta fonte não está autorizada para leitura local da planilha.</p>
      : <p className="mt-2 text-[#92918f]">Observa a fonte local autorizada com este nome. Consulta apenas a primeira linha da planilha; não valida alterações deste rascunho, executa o job ou grava dados.</p>}
    {visibleError && <p role="alert" className="mt-2 text-[#ffb3aa]">{visibleError}</p>}
    {visibleResult && <div className="mt-2 text-[#d2cec7]"><p>{visibleResult.fields.length} campos observados em {visibleResult.sourceName}</p>
      <ul className="mt-1 max-h-28 space-y-0.5 overflow-y-auto">{visibleResult.fields.map((field) => <li key={field}>{field}</li>)}</ul>
      {visibleResult.missingSource.length > 0 && <p className="mt-1 text-[#ffcb7f]">Campos do mapping local observado não encontrados no cabeçalho: {visibleResult.missingSource.join(", ")}.</p>}
      {visibleResult.mappingState === "observed" && visibleResult.missingSource.length === 0 && <p className="mt-1 text-[#b8e8cc]">Todos os campos do mapping local foram observados neste cabeçalho.</p>}
      {visibleResult.mappingState === "unverified" && <p className="mt-1 text-[#92918f]">Nenhum mapping local foi confirmado para esta leitura.</p>}
      <p className="mt-1 text-[#92918f]">A revisão geral é atualizada para a fonte salva correspondente. A observação é temporária e não salva células.</p>
      <p className="mt-1 text-[#92918f]">A leitura do cabeçalho não comprova os valores nas linhas seguintes.</p></div>}
  </section>;
}
