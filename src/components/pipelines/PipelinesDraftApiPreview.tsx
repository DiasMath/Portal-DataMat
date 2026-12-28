"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

type Pair = { source: string; target: string };
type Param = { name: string; value: string };
type PreviewResult = {
  status: "ok";
  mode: "probe" | "preview";
  jobName: string;
  columns: Array<{ name: string; dtype: string }>;
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated: boolean;
  timingsMs?: { total?: number; extraction?: number; mapping?: number };
  sourcePrevalidation?: { state: "observed" | "unverified"; sourceFields: string[]; missingSource: string[]; nullableTargets: string[] };
};
type MappingOption = { id: string; name: string };
const inputClass = "w-full rounded-lg border border-white/15 bg-[#17181c] px-3 py-2 text-sm text-[#f5f0e7] outline-none focus:border-[#ffb03f]";
const fieldName = /^[A-Za-z_][A-Za-z0-9_.-]{0,79}$/;
const errorHints: Record<string, string> = {
  AUTH_EXPIRED: "O token OAuth local venceu. Renove a conexão local e tente novamente.",
  AUTH_UNAVAILABLE: "A credencial local deste cliente não está disponível.",
  AUTH_ORIGIN_DENIED: "A credencial local pertence a outra URL base. Use a URL configurada para este cliente.",
  BUDGET_EXCEEDED: "A API excedeu o limite de tempo ou de requisições desta amostra.",
  CONFIG_UNSUPPORTED: "Algum campo desta configuração não é compatível com a prévia. Revise URL, filtros e mapping.",
  MAPPING_UNAVAILABLE: "Informe pelo menos um par de campos válido para montar o DataFrame.",
  REDIRECT_DENIED: "A API redirecionou a chamada; a prévia bloqueou o redirecionamento.",
  RESPONSE_TOO_LARGE: "A resposta da API ultrapassou o limite de tamanho da prévia.",
  UPSTREAM_ERROR: "A API não respondeu corretamente. Confira o endpoint e a autenticação local.",
  UPSTREAM_UNAUTHORIZED: "A API recusou a autenticação (401). Confira o token local.",
  UPSTREAM_FORBIDDEN: "A API negou acesso (403). Confira permissões e restrições de IP.",
  UPSTREAM_NOT_FOUND: "Endpoint não encontrado (404). Confira o caminho configurado.",
  UPSTREAM_RATE_LIMITED: "A API limitou as requisições (429). Aguarde antes de repetir.",
  UPSTREAM_UNAVAILABLE: "O serviço da API está indisponível (5xx). Tente novamente depois.",
  UPSTREAM_BAD_REQUEST: "A API rejeitou os parâmetros (4xx). Confira a configuração.",
  UPSTREAM_UNREACHABLE: "Não foi possível conectar à API. Confira rede, DNS e serviço.",
};

function cell(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function validationIssue(mode: "probe" | "preview", baseUrl: string, endpointPath: string, fields: Pair[], params: Param[]): string | null {
  let url: URL;
  try { url = new URL(baseUrl); } catch { return "Informe uma URL base HTTPS válida."; }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return "Use URL base HTTPS sem usuário, senha, query ou fragmento.";
  if (!/^[A-Za-z0-9_./~-]{1,200}$/.test(endpointPath) || endpointPath.startsWith("/") || endpointPath.split("/").some((part) => part === "." || part === "..")) return "Informe o endpoint sem / inicial e sem query string. Exemplo: v1/pedidos.";
  if (params.some((param) => !param.name.trim() || !param.value.trim())) return "Preencha o nome e o valor de cada parâmetro informado.";
  if (params.some((param) => !fieldName.test(param.name.trim()))) return "Nome de parâmetro inválido. Use letras, números, ponto, hífen ou sublinhado.";
  if (new Set(params.map((param) => param.name.trim())).size !== params.length) return "Há parâmetros de query repetidos.";
  if (mode === "preview" && (!fields.length || fields.some((pair) => !pair.source.trim() || !pair.target.trim()))) return "Para ver o DataFrame, mapeie pelo menos um campo de origem para um destino.";
  if (mode === "preview" && fields.some((pair) => !fieldName.test(pair.source.trim()) || !fieldName.test(pair.target.trim()))) return "Os campos do mapping devem começar com letra ou _ e conter apenas letras, números, ponto, hífen ou _.";
  if (mode === "preview" && new Set(fields.map((pair) => pair.source.trim())).size !== fields.length) return "Há campos de origem repetidos no mapping.";
  if (new Set(fields.map((pair) => pair.target.trim().toLocaleLowerCase("pt-BR"))).size !== fields.length) return "Há nomes de destino repetidos no mapping.";
  return null;
}

export function PipelinesDraftApiPreview({ tenantId, mappingOptions }: { tenantId: string; mappingOptions: MappingOption[] }) {
  const [capability, setCapability] = useState<{ tenantId: string; enabled: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  const [jobName, setJobName] = useState("Teste de API");
  const [baseUrl, setBaseUrl] = useState("");
  const [endpointPath, setEndpointPath] = useState("");
  const [authKind, setAuthKind] = useState<"none" | "oauth2_generic" | "api_key">("none");
  const [dataPath, setDataPath] = useState("");
  const [recordPath, setRecordPath] = useState("");
  const [paging, setPaging] = useState<"none" | "page">("none");
  const [pageParam, setPageParam] = useState("page");
  const [sizeParam, setSizeParam] = useState("pageSize");
  const [fields, setFields] = useState<Pair[]>([{ source: "", target: "" }]);
  const [params, setParams] = useState<Param[]>([]);
  const [rows, setRows] = useState(5);
  const [selectedMapping, setSelectedMapping] = useState("");
  const [mappingLoaded, setMappingLoaded] = useState(false);
  const [loadingMapping, setLoadingMapping] = useState(false);
  const [busy, setBusy] = useState<"probe" | "preview" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [resultFingerprint, setResultFingerprint] = useState("");
  const fingerprint = JSON.stringify({ jobName, baseUrl, endpointPath, authKind, dataPath, recordPath, paging, pageParam, sizeParam, fields, params, rows });
  const currentResult = resultFingerprint === fingerprint ? result : null;
  const mappingRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!tenantId || tenantId === "DEMO_ISOLADA") return;
    const controller = new AbortController();
    async function checkCapability() {
      try {
        const response = await fetch(`/api/pipelines/local-draft-preview?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
        const payload: { enabled?: boolean } = await response.json().catch(() => ({}));
        if (!controller.signal.aborted) setCapability({ tenantId, enabled: response.ok && payload.enabled === true });
      } catch { if (!controller.signal.aborted) setCapability({ tenantId, enabled: false }); }
    }
    void checkCapability();
    return () => controller.abort();
  }, [tenantId]);

  useEffect(() => () => mappingRequest.current?.abort(), [tenantId]);

  function close() {
    mappingRequest.current?.abort();
    mappingRequest.current = null;
    setLoadingMapping(false);
    setConfirm(false);
    setOpen(false);
  }

  async function loadMapping(id: string) {
    mappingRequest.current?.abort();
    setSelectedMapping(id);
    setMappingLoaded(false);
    if (!id) { setLoadingMapping(false); return; }
    const controller = new AbortController();
    mappingRequest.current = controller;
    setLoadingMapping(true);
    setIssue(null);
    try {
      const response = await fetch(`/api/pipelines/config-drafts/${encodeURIComponent(id)}?tenantId=${encodeURIComponent(tenantId)}`, { cache: "no-store", signal: controller.signal });
      const payload: { item?: { tenantId: string; kind: string; config: { fields?: Pair[] } }; error?: string } = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok || payload.item?.tenantId !== tenantId || payload.item.kind !== "mapping" || !Array.isArray(payload.item.config.fields)) throw new Error(payload.error ?? "Não foi possível carregar os campos do mapping.");
      const pairs = payload.item.config.fields.filter((pair) => pair && typeof pair.source === "string" && typeof pair.target === "string").slice(0, 50);
      if (!pairs.length) throw new Error("O mapping salvo não possui pares de campos.");
      setFields(pairs);
      setMappingLoaded(true);
      setResult(null);
    } catch (cause) { if (!controller.signal.aborted) setIssue(cause instanceof Error ? cause.message : "Falha ao ler o mapping."); }
    finally { if (mappingRequest.current === controller) { mappingRequest.current = null; setLoadingMapping(false); } }
  }

  async function execute(mode: "probe" | "preview") {
    if (busy || loadingMapping) return;
    const invalid = validationIssue(mode, baseUrl, endpointPath, fields, params);
    if (invalid) { setIssue(invalid); return; }
    setBusy(mode); setIssue(null); setResult(null); setConfirm(false);
    try {
      const config = {
        jobName: jobName.trim() || "Teste de API",
        baseUrl: baseUrl.trim(),
        endpointPath: endpointPath.trim(),
        authKind,
        ...(paging === "page" ? { paging: { mode: "page", pageParam: pageParam.trim(), sizeParam: sizeParam.trim(), size: rows, startPage: 1 } } : { paging: { mode: "none" } }),
        ...(dataPath.trim() ? { dataPath: dataPath.trim() } : {}),
        ...(recordPath.trim() ? { recordPath: recordPath.trim() } : {}),
        ...(params.length ? { params: Object.fromEntries(params.map((param) => [param.name.trim(), param.value.trim()])) } : {}),
        fields: mode === "preview" ? fields.map((pair) => ({ source: pair.source.trim(), target: pair.target.trim() })) : [],
      };
      const response = await fetch("/api/pipelines/local-draft-preview", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tenantId, mode, rows, config }) });
      const payload: PreviewResult & { error?: string; errorCode?: string } = await response.json();
      if (!response.ok || payload.status !== "ok") throw new Error((payload.errorCode && errorHints[payload.errorCode]) || payload.error || `Teste indisponível (HTTP ${response.status}).`);
      setResult(payload);
      setResultFingerprint(fingerprint);
    } catch (cause) { setIssue(cause instanceof Error ? cause.message : "Falha ao consultar a API."); }
    finally { setBusy(null); }
  }

  const updateField = (index: number, key: keyof Pair, value: string) => { setFields((current) => current.map((pair, at) => at === index ? { ...pair, [key]: value } : pair)); setMappingLoaded(false); setResult(null); };
  const updateParam = (index: number, key: keyof Param, value: string) => { setParams((current) => current.map((param, at) => at === index ? { ...param, [key]: value } : param)); setResult(null); };

  const enabled = capability?.tenantId === tenantId && capability.enabled;
  return <>
    <div className="text-right"><button type="button" onClick={() => { setIssue(null); setResult(null); setOpen(true); }} disabled={!enabled} className="rounded-lg border border-[#ffb03f]/45 px-3 py-2 text-xs font-semibold text-[#ffcb7f] hover:bg-[#ffb03f]/10 disabled:opacity-40">Testar API e DataFrame</button>{!enabled && <p role="status" className="mt-1 max-w-64 text-[.6875rem] text-[#92918f]">Disponível somente no Portal local com prévia habilitada.</p>}</div>
    <Dialog open={open} onOpenChange={(next) => { if (!busy) { if (next) setOpen(true); else close(); } }}>
      <DialogContent showCloseButton={false} className="flex max-h-[min(92vh,58rem)] w-[min(72rem,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden border-white/15 bg-[#202126] p-0 text-[#f5f0e7]">
        <div className="border-b border-white/10 px-4 py-3"><DialogTitle>Testar API e DataFrame</DialogTitle><DialogDescription className="mt-1 text-xs text-[#b9b6b1]">Teste local do cliente {tenantId}. URL, caminho e filtros ficam apenas neste formulário e não são salvos no rascunho. Não informe tokens ou senhas; a autenticação usa a configuração local do cliente.</DialogDescription></div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 text-xs">
          <div className="grid gap-3 md:grid-cols-2"><label className="space-y-1.5"><span className="block font-medium">Nome do teste</span><input value={jobName} onChange={(event) => setJobName(event.target.value)} maxLength={100} className={inputClass} /></label><label className="space-y-1.5"><span className="block font-medium">Autenticação local</span><select value={authKind} onChange={(event) => setAuthKind(event.target.value as typeof authKind)} className={inputClass}><option value="none">Sem autenticação</option><option value="oauth2_generic">OAuth2 já configurado no cliente</option><option value="api_key">Chave de API já configurada no cliente</option></select></label><label className="space-y-1.5"><span className="block font-medium">URL base HTTPS</span><input type="url" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://api.exemplo.com" autoComplete="off" className={inputClass} /></label><label className="space-y-1.5"><span className="block font-medium">Caminho do endpoint GET (sem / inicial)</span><input value={endpointPath} onChange={(event) => setEndpointPath(event.target.value)} placeholder="v1/pedidos" autoComplete="off" className={inputClass} /></label><label className="space-y-1.5"><span className="block font-medium">Caminho da lista na resposta</span><input value={dataPath} onChange={(event) => setDataPath(event.target.value)} placeholder="data.items" className={inputClass} /><span className="block text-[#92918f]">Deixe vazio se a resposta já for a lista.</span></label><label className="space-y-1.5"><span className="block font-medium">Caminho de cada registro (opcional)</span><input value={recordPath} onChange={(event) => setRecordPath(event.target.value)} placeholder="items" className={inputClass} /><span className="block text-[#92918f]">Use para listas filhas dentro de cada item.</span></label></div>
          <div className="grid gap-3 md:grid-cols-3"><label className="space-y-1.5"><span className="block font-medium">Paginação</span><select value={paging} onChange={(event) => setPaging(event.target.value as typeof paging)} className={inputClass}><option value="none">Sem paginação</option><option value="page">Por número de página</option></select></label>{paging === "page" && <><label className="space-y-1.5"><span className="block font-medium">Parâmetro da página</span><input value={pageParam} onChange={(event) => setPageParam(event.target.value)} className={inputClass} /></label><label className="space-y-1.5"><span className="block font-medium">Parâmetro do tamanho</span><input value={sizeParam} onChange={(event) => setSizeParam(event.target.value)} className={inputClass} /></label></>}</div>
          <div className="rounded-lg border border-white/10 bg-[#19191d] p-3"><div className="flex items-center justify-between gap-2"><h3 className="font-semibold">Parâmetros de query</h3><button type="button" onClick={() => setParams((current) => [...current, { name: "", value: "" }])} disabled={params.length >= 10} className="inline-flex items-center gap-1 text-[#ffcb7f] disabled:opacity-40"><Plus className="size-3.5" />Parâmetro</button></div><p className="mt-1 text-[#92918f]">Filtros do endpoint; não informe credenciais aqui.</p><div className="mt-2 space-y-2">{params.map((param, index) => <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"><input aria-label={`Nome do parâmetro ${index + 1}`} value={param.name} onChange={(event) => updateParam(index, "name", event.target.value)} placeholder="status" className={inputClass} /><input aria-label={`Valor do parâmetro ${index + 1}`} value={param.value} onChange={(event) => updateParam(index, "value", event.target.value)} placeholder="available" className={inputClass} /><button type="button" onClick={() => setParams((current) => current.filter((_, at) => at !== index))} aria-label={`Remover parâmetro ${index + 1}`} className="rounded-lg p-2 text-[#aaa8a3] hover:text-[#ff9186]"><Trash2 className="size-4" /></button></div>)}</div></div>
          <div className="rounded-lg border border-white/10 bg-[#19191d] p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold">Mapping para o DataFrame</h3><p className="mt-1 text-[#92918f]">Origem → nome da coluna exibida; pelo menos um par para montar a amostra.</p></div><button type="button" onClick={() => setFields((current) => [...current, { source: "", target: "" }])} disabled={fields.length >= 50} className="inline-flex items-center gap-1 text-[#ffcb7f] disabled:opacity-40"><Plus className="size-3.5" />Campo</button></div>{mappingOptions.length > 0 && <label className="mt-3 block space-y-1"><span className="block text-[#b9b6b1]">Copiar campos de um mapping salvo</span><select value={selectedMapping} onChange={(event) => void loadMapping(event.target.value)} disabled={loadingMapping || !!busy} className={inputClass}><option value="">Selecione um mapping...</option>{mappingOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>}{loadingMapping && <p role="status" className="mt-2 flex items-center gap-1 text-[#b9b6b1]"><LoaderCircle className="size-3.5 animate-spin" />Carregando campos...</p>}<div className="mt-2 space-y-2">{fields.map((pair, index) => <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"><input aria-label={`Campo de origem ${index + 1}`} value={pair.source} onChange={(event) => updateField(index, "source", event.target.value)} placeholder="id" className={inputClass} /><input aria-label={`Coluna de destino ${index + 1}`} value={pair.target} onChange={(event) => updateField(index, "target", event.target.value)} placeholder="pedido_id" className={inputClass} /><button type="button" onClick={() => setFields((current) => current.filter((_, at) => at !== index))} aria-label={`Remover campo ${index + 1}`} className="rounded-lg p-2 text-[#aaa8a3] hover:text-[#ff9186]"><Trash2 className="size-4" /></button></div>)}</div></div>
          <div role="status" className="flex flex-wrap gap-2 text-[.6875rem]"><span className={currentResult ? "text-[#a7dbb9]" : "text-[#92918f]"}>Conexão: {currentResult ? "confirmada nesta consulta" : "não verificada"}</span><span className={currentResult?.mode === "preview" && fields.every((pair) => currentResult.columns.some((column) => column.name === pair.target.trim())) ? "text-[#a7dbb9]" : mappingLoaded ? "text-[#ffcb7f]" : "text-[#92918f]"}>Mapping: {currentResult?.mode === "preview" && fields.every((pair) => currentResult.columns.some((column) => column.name === pair.target.trim())) ? "observado na amostra" : mappingLoaded ? "observado no rascunho salvo" : "não verificado"}</span></div>
          {currentResult?.sourcePrevalidation && <div role="status" className="rounded-lg border border-white/10 bg-[#19191d] p-3 text-xs text-[#b9b6b1]"><p>Campos de origem: {currentResult.sourcePrevalidation.state === "observed" ? "observados na amostra" : "não verificados"} · {currentResult.sourcePrevalidation.sourceFields.length} encontrados</p>{currentResult.sourcePrevalidation.missingSource.length > 0 && <p className="mt-1 text-[#ffcb7f]">Ausentes nesta amostra: {currentResult.sourcePrevalidation.missingSource.join(", ")}. Isso não comprova ausência na API inteira.</p>}{currentResult.sourcePrevalidation.nullableTargets.length > 0 && <p className="mt-1 text-[#b9b6b1]">Colunas que podem ficar vazias: {currentResult.sourcePrevalidation.nullableTargets.join(", ")}</p>}</div>}
          {issue && <p role="alert" className="rounded-lg border border-[#ff9186]/30 bg-[#ff9186]/[.05] p-3 text-[#ffb3aa]">{issue}</p>}
          {currentResult && <div role="status" className="rounded-lg border border-[#8cd7ae]/30 bg-[#8cd7ae]/[.05] p-3"><p className="font-semibold text-[#b8e8cc]">{currentResult.mode === "probe" ? "A API respondeu" : "DataFrame montado na prévia"}</p><p className="mt-1 text-[#b9b6b1]">{currentResult.rowCount} linhas · {currentResult.columns.length} colunas{currentResult.timingsMs?.total != null ? ` · ${(currentResult.timingsMs.total / 1000).toFixed(2)} s` : ""}</p>{currentResult.truncated && <p className="mt-1 text-[#ffcb7f]">A amostra atingiu o limite; a API pode ter mais registros.</p>}{currentResult.mode === "preview" && currentResult.columns.length > 0 && <div className="mt-3 max-h-72 overflow-auto rounded-lg border border-white/10 bg-[#202126]"><table className="min-w-max text-left"><thead className="sticky top-0 bg-[#292a30]"><tr>{currentResult.columns.map((column) => <th key={column.name} scope="col" title={column.dtype} className="max-w-48 px-3 py-2 font-semibold">{column.name}</th>)}</tr></thead><tbody>{currentResult.rows.map((row, index) => <tr key={index} className="border-t border-white/10">{currentResult.columns.map((column) => <td key={column.name} title={cell(row[column.name])} className="max-w-48 truncate px-3 py-2 text-[#d2cec7]">{cell(row[column.name])}</td>)}</tr>)}</tbody></table></div>}</div>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-4 py-3"><p className="text-xs text-[#b9b6b1]">Somente leitura da API · nenhuma gravação em STG ou DW</p><div className="flex flex-wrap gap-2"><button type="button" onClick={close} disabled={!!busy} className="rounded-lg border border-white/15 px-3 py-2 text-xs disabled:opacity-40">Fechar</button><select aria-label="Limite de linhas da amostra" value={rows} onChange={(event) => setRows(Number(event.target.value))} disabled={!!busy} className="rounded-lg border border-white/15 bg-[#17181c] px-2 py-2 text-xs"><option value={5}>5 linhas</option><option value={10}>10 linhas</option><option value={20}>20 linhas</option></select><button type="button" onClick={() => void execute("probe")} disabled={!!busy || loadingMapping} className="rounded-lg border border-[#ffb03f]/40 px-3 py-2 text-xs font-semibold text-[#ffcb7f] disabled:opacity-40">{busy === "probe" ? "Testando..." : "Testar conexão"}</button><button type="button" onClick={() => { const invalid = validationIssue("preview", baseUrl, endpointPath, fields, params); if (invalid) setIssue(invalid); else setConfirm(true); }} disabled={!!busy || loadingMapping} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] disabled:opacity-40">{busy === "preview" ? "Montando..." : "Ver DataFrame"}</button></div></div>
      </DialogContent>
    </Dialog>
    <Dialog open={confirm} onOpenChange={setConfirm}><DialogContent showCloseButton={false} className="max-w-md border-white/15 bg-[#202126] text-[#f5f0e7]"><DialogTitle>Consultar API para montar a amostra?</DialogTitle><DialogDescription className="text-sm text-[#b9b6b1]">Consultar até {rows} registros de {endpointPath} e aplicar {fields.length} pares de campos? Este teste acessa a API, não salva URL ou credenciais e não insere dados em STG/DW.</DialogDescription><div className="flex justify-end gap-2"><button type="button" onClick={() => setConfirm(false)} className="rounded-lg border border-white/15 px-3 py-2 text-xs">Cancelar</button><button type="button" onClick={() => void execute("preview")} disabled={!!busy} className="rounded-lg bg-[#ffb03f] px-3 py-2 text-xs font-semibold text-[#242326] disabled:opacity-40">Confirmar prévia</button></div></DialogContent></Dialog>
  </>;
}
