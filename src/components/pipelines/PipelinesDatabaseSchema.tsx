"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Database, RefreshCcw, Search } from "lucide-react";

type SchemaColumn = { name: string; type: string; nullable: boolean; ordinal: number };
type SchemaTable = { schema: string; name: string; columns: SchemaColumn[] };
type SchemaView = {
  tenantId: string;
  status: "available" | "stale" | "unavailable";
  observedAt: string | null;
  databaseAlias?: string | null;
  tables: SchemaTable[];
};

const pageSize = 20;

function searchKey(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseView(value: unknown, tenantId: string): SchemaView {
  if (!isRecord(value) || value.tenantId !== tenantId || !["available", "stale", "unavailable"].includes(String(value.status)) || !Array.isArray(value.tables)) {
    throw new Error("Resposta inválida dos metadados do banco.");
  }
  if (value.observedAt !== null && typeof value.observedAt !== "string") throw new Error("Resposta inválida dos metadados do banco.");
  if (value.databaseAlias !== undefined && value.databaseAlias !== null && typeof value.databaseAlias !== "string") throw new Error("Resposta inválida dos metadados do banco.");
  const tables = value.tables.map((table): SchemaTable => {
    if (!isRecord(table) || typeof table.schema !== "string" || typeof table.name !== "string" || !Array.isArray(table.columns)) {
      throw new Error("Resposta inválida dos metadados do banco.");
    }
    const columns = table.columns.map((column): SchemaColumn => {
      if (!isRecord(column) || typeof column.name !== "string" || typeof column.type !== "string" || typeof column.nullable !== "boolean" || !Number.isSafeInteger(column.ordinal)) {
        throw new Error("Resposta inválida dos metadados do banco.");
      }
      return { name: column.name, type: column.type, nullable: column.nullable, ordinal: column.ordinal as number };
    });
    return { schema: table.schema, name: table.name, columns: columns.sort((a, b) => a.ordinal - b.ordinal) };
  });
  return {
    tenantId,
    status: value.status as SchemaView["status"],
    observedAt: value.observedAt as string | null,
    databaseAlias: value.databaseAlias as string | null | undefined,
    tables: tables.sort((a, b) => `${a.schema}.${a.name}`.localeCompare(`${b.schema}.${b.name}`, "pt-BR")),
  };
}

function observationLabel(observedAt: string | null): string {
  if (!observedAt) return "Data da leitura indisponível";
  const timestamp = Date.parse(observedAt);
  return Number.isFinite(timestamp) ? `Leitura em ${new Date(timestamp).toLocaleString("pt-BR")}` : "Data da leitura indisponível";
}

export function PipelinesDatabaseSchema({ tenantId }: { tenantId: string }) {
  const [expanded, setExpanded] = useState(false);
  const [storedSchema, setSchema] = useState<SchemaView | null>(null);
  const schema = storedSchema?.tenantId === tenantId ? storedSchema : null;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);

  useEffect(() => {
    setQuery("");
    setPage(0);
    setSchema(null);
    if (!expanded || !tenantId) { setLoading(false); setError(null); return; }
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/pipelines/schema?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? "Você não tem acesso aos metadados deste cliente." : "Não foi possível consultar os metadados do banco.");
        const parsed = parseView(payload, tenantId);
        if (!controller.signal.aborted) setSchema(parsed);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Não foi possível consultar os metadados do banco.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [tenantId, expanded, reload]);

  const normalizedQuery = searchKey(query.trim());
  const filtered = useMemo(() => {
    if (!schema || schema.status === "unavailable") return [];
    if (!normalizedQuery) return schema.tables;
    return schema.tables.filter((table) => searchKey(`${table.schema} ${table.name}`).includes(normalizedQuery) || table.columns.some((column) => searchKey(column.name).includes(normalizedQuery)));
  }, [schema, normalizedQuery]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  return <section aria-label="Tabelas e colunas do banco" className="min-w-0 overflow-hidden rounded-xl border border-white/10 bg-[#202126] text-[#f5f0e7]">
    <div className={`flex flex-wrap items-start justify-between gap-3 px-4 py-3 ${expanded ? "border-b border-white/10" : ""}`}>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)} className="group flex min-w-0 flex-1 items-start gap-2 text-left focus-visible:rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ffb03f]"><Database className="mt-0.5 size-4 shrink-0 text-[#ffb03f]" aria-hidden="true" /><span><span className="block text-sm font-semibold">Tabelas do banco</span><span className="mt-1 block text-xs text-[#b9b6b1]">Estrutura observada, sem registros ou valores de dados.</span></span><ChevronDown className={`mt-0.5 size-4 shrink-0 text-[#b9b6b1] transition-transform group-hover:text-[#ffb03f] ${expanded ? "rotate-180" : ""}`} aria-hidden="true" /></button>
      {expanded && <button type="button" onClick={() => setReload((value) => value + 1)} disabled={!tenantId || loading} aria-label="Atualizar metadados do banco" title="Atualizar metadados" className="rounded-lg border border-white/15 p-2 text-[#b9b6b1] hover:border-[#ffb03f]/50 hover:text-[#ffb03f] disabled:opacity-40"><RefreshCcw className={`size-4 ${loading ? "animate-spin" : ""}`} /></button>}
    </div>
    {expanded && (loading ? <div role="status" aria-label="Carregando metadados do banco" className="space-y-2 p-4"><div className="brand-skeleton h-9 rounded-lg" /><div className="brand-skeleton h-14 rounded-lg" /><div className="brand-skeleton h-14 rounded-lg" /></div>
      : error ? <div role="alert" className="p-4 text-sm text-[#ffb3aa]">{error}<button type="button" onClick={() => setReload((value) => value + 1)} className="ml-2 font-medium text-[#ffcb7f] underline-offset-2 hover:underline">Tentar novamente</button></div>
      : !tenantId ? <p className="p-4 text-sm text-[#b9b6b1]">Selecione um cliente para consultar a estrutura do banco.</p>
      : !schema || schema.status === "unavailable" ? <p role="status" className="p-4 text-sm text-[#b9b6b1]">Ainda não há metadados do banco disponíveis para {tenantId}.</p>
      : <>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 text-xs text-[#b9b6b1]"><span>{schema.databaseAlias ? `${schema.databaseAlias} · ` : ""}{observationLabel(schema.observedAt)}{schema.status === "stale" && <strong className="ml-2 text-[#ffcb7f]">Leitura desatualizada</strong>}</span><span>{filtered.length} de {schema.tables.length} tabelas</span></div>
        <label className="relative mx-4 mt-3 block"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#92918f]" aria-hidden="true" /><input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} aria-label="Buscar tabela ou coluna" placeholder="Buscar tabela ou coluna" className="w-full rounded-lg border border-white/15 bg-[#17181c] py-2 pl-9 pr-3 text-xs text-[#f5f0e7] outline-none placeholder:text-[#92918f] focus:border-[#ffb03f]" /></label>
        {filtered.length ? <div className="max-h-[min(56vh,38rem)] space-y-2 overflow-y-auto p-4">{visible.map((table) => <details key={`${table.schema}:${table.name}`} className="group rounded-lg border border-white/10 bg-[#19191d] open:border-[#ffb03f]/30"><summary className="cursor-pointer px-3 py-2.5 text-sm marker:text-[#ffb03f] hover:bg-white/[.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ffb03f]"><span className="ml-1 font-medium">{table.schema ? `${table.schema}.` : ""}{table.name}</span><span className="ml-2 text-xs text-[#92918f]">{table.columns.length} colunas</span></summary><div className="max-h-64 overflow-auto border-t border-white/10"><table className="w-full min-w-[24rem] border-collapse text-left text-xs"><thead className="sticky top-0 bg-[#202126] text-[#aaa8a3]"><tr><th className="px-3 py-2 font-medium">Coluna</th><th className="px-3 py-2 font-medium">Tipo</th><th className="px-3 py-2 font-medium">Nulo</th></tr></thead><tbody>{table.columns.map((column) => <tr key={`${column.ordinal}:${column.name}`} className="border-t border-white/[.06]"><td className="px-3 py-2 font-medium text-[#f5f0e7]">{column.name}</td><td className="px-3 py-2 text-[#b9b6b1]">{column.type}</td><td className="px-3 py-2 text-[#b9b6b1]">{column.nullable ? "Sim" : "Não"}</td></tr>)}</tbody></table></div></details>)}</div> : <p className="p-6 text-center text-xs text-[#b9b6b1]">Nenhuma tabela ou coluna corresponde à busca.</p>}
        {filtered.length > pageSize && <div className="flex items-center justify-between gap-3 border-t border-white/10 px-4 py-3 text-xs text-[#b9b6b1]"><span>Página {currentPage + 1} de {pageCount}</span><div className="flex gap-2"><button type="button" onClick={() => setPage((value) => Math.max(0, value - 1))} disabled={currentPage === 0} className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2 py-1.5 disabled:opacity-40"><ChevronLeft className="size-3.5" />Anterior</button><button type="button" onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))} disabled={currentPage >= pageCount - 1} className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2 py-1.5 disabled:opacity-40">Próxima<ChevronRight className="size-3.5" /></button></div></div>}
      </>)}
  </section>;
}
