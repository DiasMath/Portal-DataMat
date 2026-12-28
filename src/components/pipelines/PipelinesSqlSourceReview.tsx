"use client";

import { useEffect, useRef, useState } from "react";

type Column = { name: string; type: string; nullable: boolean; ordinal: number };
type Result = { observation: { sourceName: string; capturedAt: string; evidence: "sql_table_metadata"; complete: false }; table: { schema: string; name: string }; columns: Column[] };

export function PipelinesSqlSourceReview({ tenantId, name, config, onObserved }: { tenantId: string; name: string; config: Record<string, unknown>; onObserved?: () => void }) {
  const [capability, setCapability] = useState<{ signature: string; enabled: boolean } | null>(null);
  const [busySignature, setBusySignature] = useState<string | null>(null);
  const [result, setResult] = useState<{ signature: string; value: Result } | null>(null);
  const [error, setError] = useState<{ signature: string; value: string } | null>(null);
  const type = config.type;
  const connectionRef = String(config.connectionRef ?? "");
  const objectRef = String(config.objectRef ?? "");
  const signature = JSON.stringify({ tenantId, name, config });
  const latestSignature = useRef(signature);
  const requestId = useRef(0);
  const postController = useRef<AbortController | null>(null);
  latestSignature.current = signature;
  const busy = busySignature === signature;
  const visibleResult = result?.signature === signature ? result.value : null;
  const visibleError = error?.signature === signature ? error.value : null;
  const tableRefValid = /^[A-Za-z_][A-Za-z0-9_]{0,63}\.[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(objectRef);
  const fieldsReady = !!name.trim() && !!connectionRef.trim() && tableRefValid && config.queryRef === undefined;
  const checked = capability?.signature === signature;
  const enabled = checked && capability?.enabled === true;
  const canInspect = enabled && !busy && fieldsReady;

  useEffect(() => { setResult(null); setError(null); }, [signature]);
  useEffect(() => () => { postController.current?.abort(); requestId.current += 1; }, [signature]);

  useEffect(() => {
    if (type !== "database" || !fieldsReady) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch("/api/pipelines/local-sql-source", { cache: "no-store", signal: controller.signal })
        .then(async (response) => response.ok ? response.json() as Promise<{ enabled?: boolean }> : { enabled: false })
        .then((data) => { if (!controller.signal.aborted) setCapability({ signature, enabled: data.enabled === true }); })
        .catch(() => { if (!controller.signal.aborted) setCapability({ signature, enabled: false }); });
    }, 200);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [signature, type, fieldsReady]);

  if (type !== "database") return null;
  async function inspect() {
    if (!canInspect) return;
    const requested = signature;
    const id = ++requestId.current;
    const controller = new AbortController();
    postController.current?.abort();
    postController.current = controller;
    setBusySignature(requested); setError(null); setResult(null);
    try {
      const response = await fetch("/api/pipelines/local-sql-source", { method: "POST", cache: "no-store", signal: controller.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, kind: "source", name: name.trim(), config }) });
      const payload: Result & { error?: string } = await response.json().catch(() => ({} as Result));
      if (!response.ok || !payload.table || !Array.isArray(payload.columns) || payload.observation?.evidence !== "sql_table_metadata") throw new Error(payload.error ?? "Metadados indisponíveis.");
      if (!controller.signal.aborted && id === requestId.current && requested === latestSignature.current) { setResult({ signature: requested, value: payload }); onObserved?.(); }
    } catch (cause) { if (!controller.signal.aborted && id === requestId.current && requested === latestSignature.current) setError({ signature: requested, value: cause instanceof Error ? cause.message : "Metadados indisponíveis." }); }
    finally { if (id === requestId.current) { postController.current = null; setBusySignature(null); } }
  }

  return <section aria-label="Colunas da origem SQL" className="rounded-lg border border-white/10 bg-[#19191d] p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="font-semibold text-[#f5f0e7]">Estrutura da tabela SQL</h3><p className="mt-1 text-[#92918f]">{visibleResult ? "Tabela observada nesta leitura" : "Campos ainda não verificados"}</p></div>
      <button type="button" onClick={() => void inspect()} disabled={!canInspect} className="rounded-lg border border-[#ffb03f]/40 px-2 py-1 text-[#ffcb7f] disabled:opacity-40">{busy ? "Lendo colunas..." : "Ler colunas"}</button>
    </div>
    {!name.trim() || !connectionRef.trim() ? <p className="mt-2 text-[#92918f]">Informe o nome da fonte e o alias da conexão para ler as colunas.</p>
      : config.queryRef !== undefined ? <p className="mt-2 text-[#ffcb7f]">Este leitor consulta apenas uma tabela autorizada; consultas SQL livres permanecem não verificadas.</p>
      : !tableRefValid ? <p className="mt-2 text-[#ffcb7f]">Informe o objeto no formato schema.tabela para consultar metadados.</p>
      : !checked ? <p role="status" className="mt-2 text-[#92918f]">Verificando leitor local para esta seleção...</p>
      : !enabled ? <p className="mt-2 text-[#92918f]">Leitor local indisponível. Requer conta SQL de leitura e tabela autorizada.</p>
      : <p className="mt-2 text-[#92918f]">O leitor está disponível. A autorização desta tabela é verificada ao ler; somente metadados serão consultados, sem salvar o rascunho.</p>}
    {visibleError && <p role="alert" className="mt-2 text-[#ffb3aa]">{visibleError}</p>}
    {visibleResult && <div role="status" className="mt-3 space-y-2 text-[#d2cec7]">
      <p><strong className="text-[#b8e8cc]">{visibleResult.columns.length} colunas observadas</strong> em <span className="font-mono text-[#f5f0e7]">{visibleResult.table.schema}.{visibleResult.table.name}</span> · {new Date(visibleResult.observation.capturedAt).toLocaleString("pt-BR")}</p>
      {visibleResult.columns.length > 0 ? <div className="max-h-48 overflow-auto rounded-lg border border-white/10"><table className="w-full min-w-[20rem] text-left"><thead className="sticky top-0 bg-[#292a30] text-[#f5f0e7]"><tr><th scope="col" className="px-2 py-1.5 font-semibold">Coluna</th><th scope="col" className="px-2 py-1.5 font-semibold">Tipo</th><th scope="col" className="px-2 py-1.5 font-semibold">Aceita nulo</th></tr></thead><tbody>{visibleResult.columns.map((column) => <tr key={column.ordinal} className="border-t border-white/10"><td className="px-2 py-1.5 font-mono">{column.name}</td><td className="px-2 py-1.5 text-[#b9b6b1]">{column.type}</td><td className="px-2 py-1.5 text-[#b9b6b1]">{column.nullable ? "Sim" : "Não"}</td></tr>)}</tbody></table></div> : <p className="text-[#ffcb7f]">A tabela não retornou colunas nesta leitura.</p>}
      <p className="text-[#92918f]">A observação é temporária e atualiza a revisão geral se houver uma fonte salva correspondente. O resultado de uma consulta livre, os destinos STG e a execução do job continuam não verificados.</p>
    </div>}
  </section>;
}
