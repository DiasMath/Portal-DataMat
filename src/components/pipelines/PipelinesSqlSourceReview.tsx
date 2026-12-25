"use client";

import { useEffect, useRef, useState } from "react";

type Column = { name: string; type: string; nullable: boolean; ordinal: number };
type Result = { observation: { sourceName: string; capturedAt: string; complete: false }; table: { schema: string; name: string }; columns: Column[] };

export function PipelinesSqlSourceReview({ tenantId, name, config }: { tenantId: string; name: string; config: Record<string, unknown> }) {
  const [enabled, setEnabled] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const type = config.type;
  const connectionRef = String(config.connectionRef ?? "");
  const objectRef = String(config.objectRef ?? "");
  const signature = JSON.stringify({ tenantId, name, config });
  const latestSignature = useRef(signature);
  latestSignature.current = signature;

  useEffect(() => { setResult(null); setError(null); }, [signature]);

  useEffect(() => {
    if (type !== "database") return;
    const controller = new AbortController();
    void fetch("/api/pipelines/local-sql-source", { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() as Promise<{ enabled?: boolean }> : { enabled: false })
      .then((data) => { if (!controller.signal.aborted) { setEnabled(data.enabled === true); setChecked(true); } })
      .catch(() => { if (!controller.signal.aborted) setChecked(true); });
    return () => controller.abort();
  }, [type]);

  if (type !== "database") return null;
  async function inspect() {
    if (!enabled || busy) return;
    const requested = signature;
    setBusy(true); setError(null); setResult(null);
    try {
      const response = await fetch("/api/pipelines/local-sql-source", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, kind: "source", name: name.trim(), config }) });
      const payload: Result & { error?: string } = await response.json();
      if (!response.ok || !payload.table || !Array.isArray(payload.columns)) throw new Error(payload.error ?? "Metadados indisponíveis.");
      if (requested === latestSignature.current) setResult(payload);
    } catch (cause) { if (requested === latestSignature.current) setError(cause instanceof Error ? cause.message : "Metadados indisponíveis."); }
    finally { setBusy(false); }
  }

  return <section aria-label="Colunas da origem SQL" className="rounded-lg border border-white/10 bg-[#19191d] p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-[#f5f0e7]">Colunas da origem SQL</h3>
      <button type="button" onClick={() => void inspect()} disabled={!enabled || busy || !name.trim() || !connectionRef || !objectRef}
        className="rounded-lg border border-[#ffb03f]/40 px-2 py-1 text-[#ffcb7f] disabled:opacity-40">{busy ? "Lendo colunas..." : "Ler colunas"}</button></div>
    {!checked ? <p role="status" className="mt-2 text-[#92918f]">Verificando leitor local...</p>
      : !enabled ? <p className="mt-2 text-[#92918f]">Leitor local indisponível. Requer conta SQL de leitura e tabela autorizada.</p>
      : <p className="mt-2 text-[#92918f]">Consulta somente metadados da tabela autorizada, sem ler linhas nem salvar o rascunho.</p>}
    {error && <p role="alert" className="mt-2 text-[#ffb3aa]">{error}</p>}
    {result && <div className="mt-2 text-[#d2cec7]"><p>{result.table.schema}.{result.table.name} · {result.columns.length} colunas observadas</p>
      <ul className="mt-1 max-h-28 space-y-0.5 overflow-y-auto">{result.columns.map((column) => <li key={column.ordinal}>{column.name} <span className="text-[#92918f]">{column.type}{column.nullable ? " · aceita nulo" : ""}</span></li>)}</ul>
      <p className="mt-1 text-[#92918f]">Esta leitura não confirma o resultado de uma consulta livre nem a execução do job.</p></div>}
  </section>;
}
