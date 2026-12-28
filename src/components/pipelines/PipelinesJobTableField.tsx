"use client";

import { useEffect, useState } from "react";

type ObservedTable = { schema: string; name: string };
type ObservedSchema = { tenantId: string; status: "available" | "stale" | "unavailable"; tables: ObservedTable[] };

const inputClass = "w-full rounded-lg border border-white/15 bg-[#17181c] px-3 py-2 text-sm text-[#f5f0e7] outline-none focus:border-[#ffb03f]";

function parseObservedSchema(value: unknown, tenantId: string): ObservedSchema {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Resposta de tabelas inválida.");
  const data = value as Record<string, unknown>;
  if (data.tenantId !== tenantId || !["available", "stale", "unavailable"].includes(String(data.status)) || !Array.isArray(data.tables)) throw new Error("Resposta de tabelas inválida.");
  const tables = data.tables.map((item): ObservedTable => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Resposta de tabelas inválida.");
    const row = item as Record<string, unknown>;
    if (typeof row.schema !== "string" || typeof row.name !== "string") throw new Error("Resposta de tabelas inválida.");
    return { schema: row.schema, name: row.name };
  });
  return { tenantId, status: data.status as ObservedSchema["status"], tables };
}

export function PipelinesJobTableField({ tenantId, value, onChange }: { tenantId: string; value: string; onChange: (value: string) => void }) {
  const [storedSchema, setSchema] = useState<ObservedSchema | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const schema = storedSchema?.tenantId === tenantId ? storedSchema : null;

  useEffect(() => {
    if (!tenantId || tenantId === "DEMO_ISOLADA") return;
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(false);
      try {
        const response = await fetch(`/api/pipelines/schema?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Falha ao consultar tabelas.");
        const data: unknown = await response.json();
        const parsed = parseObservedSchema(data, tenantId);
        if (!controller.signal.aborted) setSchema(parsed);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [tenantId]);

  const tables = schema?.status === "available" || schema?.status === "stale" ? schema.tables : [];
  const unique = tables.filter((table) => tables.filter((other) => other.name.toLocaleLowerCase("pt-BR") === table.name.toLocaleLowerCase("pt-BR")).length === 1);
  const ambiguousCount = tables.length - unique.length;
  return <div className="space-y-1.5">
    <label className="block space-y-1.5"><span className="text-xs font-medium text-[#d2cec7]">Tabela STG</span><input value={value} onChange={(event) => onChange(event.target.value)} className={inputClass} /></label>
    {unique.length > 0 && <select value="" onChange={(event) => { if (event.target.value) onChange(event.target.value); }} aria-label="Usar tabela STG observada" className={`${inputClass} text-xs`}><option value="">Usar tabela observada...</option>{unique.map((table) => <option key={`${table.schema}.${table.name}`} value={table.name}>{table.schema}.{table.name}</option>)}</select>}
    {schema?.status === "stale" && <p className="text-[.6875rem] text-[#ffcb7f]">Leitura antiga: confirme a estrutura antes de usar a sugestão.</p>}
    {ambiguousCount > 0 && <p className="text-[.6875rem] text-[#92918f]">Tabelas com nome repetido em outros schemas exigem preenchimento manual.</p>}
    {schema?.status === "unavailable" && <p className="text-[.6875rem] text-[#92918f]">Sem tabelas observadas. Informe o nome manualmente.</p>}
    {loading && <p className="text-[.6875rem] text-[#92918f]">Consultando tabelas observadas...</p>}
    {error && <p className="text-[.6875rem] text-[#92918f]">Sugestões indisponíveis. Informe o nome manualmente.</p>}
  </div>;
}
