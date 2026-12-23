"use client";

import { Trash2 } from "lucide-react";
import type { ReactNode } from "react";

type Kind = "tenant" | "source" | "job" | "mapping";
type Config = Record<string, unknown>;
type Option = { value: string; label: string };
const inputClass = "w-full rounded-lg border border-white/15 bg-[#17181c] px-3 py-2 text-sm text-[#f5f0e7] outline-none focus:border-[#ffb03f]";
const authOptions: Option[] = ["none", "oauth2_generic", "oauth2_client_credentials", "api_key", "basic_auth", "service_account"].map((value) => ({ value, label: value.replaceAll("_", " ") }));
const sourceTypes: Option[] = ["api", "file", "db", "google_sheets", "google_drive"].map((value) => ({ value, label: value.replaceAll("_", " ") }));

function group(config: Config, path: string): Config {
  const value = path.split(".").reduce<unknown>((current, key) => current && typeof current === "object" && !Array.isArray(current) ? (current as Config)[key] : undefined, config);
  return value && typeof value === "object" && !Array.isArray(value) ? value as Config : {};
}

function read(config: Config, key: string, parent?: string): unknown { return parent ? group(config, parent)[key] : config[key]; }

function Field({ label, value, onChange, type = "text", min, max, hint }: { label: string; value: string; onChange: (value: string) => void; type?: "text" | "number"; min?: number; max?: number; hint?: string }) {
  return <label className="block space-y-1"><span className="text-xs text-[#d2cec7]">{label}</span><input type={type} min={min} max={max} value={value} onChange={(event) => onChange(event.target.value)} className={inputClass} />{hint && <span className="block text-[.6875rem] text-[#92918f]">{hint}</span>}</label>;
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: Option[] }) {
  return <label className="block space-y-1"><span className="text-xs text-[#d2cec7]">{label}</span><select value={value} onChange={(event) => onChange(event.target.value)} className={inputClass}><option value="">Não definido</option>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
}

function ArrayFields({ label, values, onChange }: { label: string; values: string[]; onChange: (values: string[]) => void }) {
  return <div className="space-y-1.5"><div className="flex items-center justify-between"><span className="text-xs text-[#d2cec7]">{label}</span><button type="button" onClick={() => onChange([...values, ""])} disabled={values.length >= 100} className="text-xs font-semibold text-[#ffb03f] disabled:opacity-40">+ referência</button></div>{values.map((value, index) => <div key={index} className="flex gap-1"><input aria-label={`${label} ${index + 1}`} value={value} onChange={(event) => onChange(values.map((item, at) => at === index ? event.target.value : item))} className={inputClass} /><button type="button" onClick={() => onChange(values.filter((_, at) => at !== index))} aria-label={`Remover ${label} ${index + 1}`} className="rounded-lg p-2 text-[#aaa8a3] hover:text-[#ff9186]"><Trash2 className="size-4" /></button></div>)}</div>;
}
function YearFields({ values, onChange }: { values: number[]; onChange: (values: number[]) => void }) {
  return <div className="space-y-1.5"><div className="flex items-center justify-between"><span className="text-xs text-[#d2cec7]">Anos da carga completa</span><button type="button" onClick={() => onChange([...values, new Date().getFullYear()])} disabled={values.length >= 50} className="text-xs font-semibold text-[#ffb03f] disabled:opacity-40">+ ano</button></div>{values.map((year, index) => <div key={index} className="flex gap-1"><input type="number" min={2000} max={2200} aria-label={`Ano ${index + 1}`} value={year} onChange={(event) => onChange(values.map((item, at) => at === index ? Number(event.target.value) : item))} className={inputClass} /><button type="button" onClick={() => onChange(values.filter((_, at) => at !== index))} aria-label={`Remover ano ${index + 1}`} className="rounded-lg p-2 text-[#aaa8a3] hover:text-[#ff9186]"><Trash2 className="size-4" /></button></div>)}</div>;
}

type Pair = { source: string; target: string };
function PairFields({ label, values, onChange }: { label: string; values: Pair[]; onChange: (values: Pair[]) => void }) {
  return <div className="space-y-1.5 sm:col-span-2"><div className="flex items-center justify-between"><span className="text-xs text-[#d2cec7]">{label}</span><button type="button" onClick={() => onChange([...values, { source: "", target: "" }])} disabled={values.length >= 100} className="text-xs font-semibold text-[#ffb03f] disabled:opacity-40">+ par</button></div>{values.map((pair, index) => <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-1"><input aria-label={`${label} origem ${index + 1}`} value={pair.source} onChange={(event) => onChange(values.map((row, at) => at === index ? { ...row, source: event.target.value } : row))} className={inputClass} /><input aria-label={`${label} destino ${index + 1}`} value={pair.target} onChange={(event) => onChange(values.map((row, at) => at === index ? { ...row, target: event.target.value } : row))} className={inputClass} /><button type="button" onClick={() => onChange(values.filter((_, at) => at !== index))} aria-label={`Remover par ${index + 1}`} className="rounded-lg p-2 text-[#aaa8a3] hover:text-[#ff9186]"><Trash2 className="size-4" /></button></div>)}</div>;
}

type Rule = { field: string; nullable?: boolean; unique?: boolean };
function RuleFields({ values, onChange }: { values: Rule[]; onChange: (values: Rule[]) => void }) {
  return <div className="space-y-1.5 sm:col-span-2"><div className="flex items-center justify-between"><span className="text-xs text-[#d2cec7]">Regras por campo</span><button type="button" onClick={() => onChange([...values, { field: "" }])} disabled={values.length >= 100} className="text-xs font-semibold text-[#ffb03f] disabled:opacity-40">+ regra</button></div>{values.map((rule, index) => <div key={index} className="grid gap-1 sm:grid-cols-[1fr_auto_auto_auto]"><input aria-label={`Campo da regra ${index + 1}`} value={rule.field} onChange={(event) => onChange(values.map((row, at) => at === index ? { ...row, field: event.target.value } : row))} className={inputClass} /><label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={rule.nullable ?? false} onChange={(event) => onChange(values.map((row, at) => at === index ? { ...row, nullable: event.target.checked } : row))} />Aceita nulo</label><label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={rule.unique ?? false} onChange={(event) => onChange(values.map((row, at) => at === index ? { ...row, unique: event.target.checked } : row))} />Único</label><button type="button" onClick={() => onChange(values.filter((_, at) => at !== index))} aria-label={`Remover regra ${index + 1}`} className="rounded-lg p-2 text-[#aaa8a3] hover:text-[#ff9186]"><Trash2 className="size-4" /></button></div>)}</div>;
}

export function PipelinesAdvancedFields({ kind, config, onChange }: { kind: Kind; config: Config; onChange: (config: Config) => void }) {
  const set = (key: string, value: unknown, parent?: string) => {
    const parts = parent ? parent.split(".") : [];
    const next = { ...config };
    let target = next;
    for (const part of parts) { target[part] = { ...group(target, part) }; target = target[part] as Config; }
    if (value === "" || value === undefined || (Array.isArray(value) && value.length === 0)) delete target[key];
    else target[key] = value;
    for (let index = parts.length - 1; index >= 0; index--) {
      const owner = index === 0 ? next : group(next, parts.slice(0, index).join("."));
      if (!Object.keys(group(next, parts.slice(0, index + 1).join("."))).length) delete owner[parts[index]];
    }
    onChange(next);
  };
  const txt = (key: string, label: string, parent?: string, hint?: string) => <Field key={`${parent}-${key}`} label={label} value={String(read(config, key, parent) ?? "")} onChange={(value) => set(key, value, parent)} hint={hint} />;
  const num = (key: string, label: string, min: number, max: number, parent?: string) => <Field key={`${parent}-${key}`} label={label} type="number" min={min} max={max} value={String(read(config, key, parent) ?? "")} onChange={(value) => set(key, value === "" ? "" : Number(value), parent)} />;
  const sel = (key: string, label: string, options: Option[], parent?: string) => <Select key={`${parent}-${key}`} label={label} value={String(read(config, key, parent) ?? "")} onChange={(value) => set(key, value, parent)} options={options} />;
  const flag = (key: string, label: string, parent?: string) => <Select key={`${parent}-${key}`} label={label} value={read(config, key, parent) === true ? "true" : read(config, key, parent) === false ? "false" : ""} onChange={(value) => set(key, value === "" ? "" : value === "true", parent)} options={[{ value: "true", label: "Sim" }, { value: "false", label: "Não" }]} />;
  const list = (key: string, label: string, parent?: string) => <ArrayFields key={`${parent}-${key}`} label={label} values={Array.isArray(read(config, key, parent)) ? read(config, key, parent) as string[] : []} onChange={(value) => set(key, value, parent)} />;
  const section = (title: string, content: ReactNode) => <details key={title} className="rounded-lg border border-white/10 bg-[#19191d] px-3 py-2"><summary className="cursor-pointer text-xs font-semibold text-[#d2cec7]">{title}</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">{content}</div></details>;

  if (kind === "tenant") return section("Banco e ingestão (opcional)", <>{txt("databaseRef", "Alias do banco", undefined, "Nome lógico; não informe conexão ou senha.")}{num("workersPerClient", "Workers por cliente", 1, 128)}{sel("ifExists", "Se a tabela existir", ["append", "replace", "fail"].map((value) => ({ value, label: value })), "ingest")}{num("chunksize", "Tamanho do lote", 1, 1000000, "ingest")}{sel("method", "Método", [{ value: "multi", label: "Multi" }, { value: "single", label: "Único" }], "ingest")}</>);
  if (kind === "source") return section("Conexão e objeto (aliases opcionais)", <>{sel("authKind", "Tipo de autenticação", authOptions)}{txt("authRef", "Alias da autenticação")}{txt("baseUrlEnvRef", "Nome da variável de URL base")}{txt("fileRef", "Alias do arquivo")}{txt("queryRef", "Alias da consulta")}{txt("spreadsheetRef", "Alias da planilha")}{txt("sheetRef", "Alias da aba")}{txt("sheetRangeRef", "Alias do intervalo")}{txt("googleFileRef", "Alias do arquivo Google")}{txt("destinationRef", "Alias do destino")}</>);
  if (kind === "job") return <div className="space-y-2">
    {section("Identidade e destino", <>{sel("jobType", "Tipo do job", sourceTypes)}{txt("dbNameRef", "Alias do banco")}{txt("table", "Tabela de destino")}</>)}
    {section("API e paginação", <>{txt("endpointRef", "Alias do endpoint", "api")}{sel("mode", "Modo de paginação", ["page", "offset", "cursor", "none"].map((value) => ({ value, label: value })), "api.paging")}{txt("pageParam", "Parâmetro de página", "api.paging")}{txt("sizeParam", "Parâmetro de tamanho", "api.paging")}{num("size", "Tamanho da página", 1, 10000, "api.paging")}{num("startPage", "Página inicial", 0, 1000000, "api.paging")}{txt("dataPathRef", "Alias do caminho de dados", "api")}{txt("detailDataPathRef", "Alias do caminho de detalhe", "api")}{txt("idKey", "Campo de ID", "api")}{flag("enrichById", "Enriquecer por ID", "api")}{sel("enrichmentStrategy", "Estratégia", [{ value: "sequential", label: "Sequencial" }, { value: "concurrent", label: "Concorrente" }], "api")}{num("requestsPerMinute", "Requisições por minuto", 1, 100000, "api")}{num("enrichmentRequestsPerMinute", "Requisições de enriquecimento por minuto", 1, 100000, "api")}{num("delayBetweenPagesMs", "Pausa entre páginas (ms)", 0, 3600000, "api")}{num("maxPasses", "Passagens máximas", 1, 10000, "api")}{txt("paramSequenceRef", "Alias de sequência de parâmetros", "api")}{txt("parentSyncRef", "Alias do sync pai", "api")}{list("paramRefs", "Parâmetros", "api")}{list("paramMatrixRefs", "Matrizes de parâmetros", "api")}</>)}
    {section("Carga e períodos", <>{sel("mergeMode", "Modo de merge", [{ value: "legacy", label: "Legado" }, { value: "iodku", label: "IODKU" }], "load")}{flag("deleteInsert", "Apagar e inserir", "load")}{flag("parallel", "Paralelo", "load")}{num("minRows", "Mínimo de linhas", 0, 1000000000, "load")}{flag("enabled", "Incremental habilitado", "load.incremental")}{num("daysToLoad", "Dias do incremental", 1, 10000, "load.incremental")}{txt("dateParamStart", "Parâmetro de início incremental", "load.incremental")}{txt("dateParamEnd", "Parâmetro de fim incremental", "load.incremental")}{txt("dateFormat", "Formato da data incremental", "load.incremental")}<YearFields values={Array.isArray(group(config, "load.full").years) ? group(config, "load.full").years as number[] : []} onChange={(value) => set("years", value, "load.full")} />{num("weekday", "Dia da semana (1–7)", 1, 7, "load.full")}{flag("deleteInsert", "Apagar e inserir na carga completa", "load.full")}{txt("dateParamStart", "Parâmetro de início completo", "load.full")}{txt("dateParamEnd", "Parâmetro de fim completo", "load.full")}{txt("dateFormat", "Formato da data completa", "load.full")}{txt("dateFilterParam", "Parâmetro do filtro de data", "load.full")}{txt("dateFilterValueRef", "Alias do valor de filtro", "load.full")}</>)}
  </div>;
  return <div className="space-y-2">
    {section("Chaves, comparação e registros", <>{list("keyCols", "Colunas chave")}{list("compareCols", "Colunas de comparação")}{txt("recordPathRef", "Alias do caminho de registros")}{list("metaCols", "Colunas de metadados")}{txt("metaPrefix", "Prefixo de metadados")}{txt("dateCol", "Coluna de data")}</>)}
    {section("Itens filhos e numeração", <>{txt("lineNumberColumn", "Coluna do número da linha")}{num("lineNumberStart", "Número inicial", 0, 1000000)}{txt("lineNumberParentCol", "Coluna do item pai")}<PairFields label="Campos herdados do item pai" values={Array.isArray(config.inheritFromParent) ? config.inheritFromParent as Pair[] : []} onChange={(value) => set("inheritFromParent", value)} /><RuleFields values={Array.isArray(config.validationRules) ? config.validationRules as Rule[] : []} onChange={(value) => set("validationRules", value)} /></>)}
  </div>;
}
