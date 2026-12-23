import type { ConfigDraft } from "./config-draft";

export type ReviewState = "needs_runtime_review" | "metadata_only" | "manual";
export type ReviewIssueCode =
  | "connection_reference"
  | "base_url_reference"
  | "endpoint_reference"
  | "parent_endpoint_reference"
  | "parameter_values"
  | "date_format_reference"
  | "date_filter_value_reference"
  | "spreadsheet_reference"
  | "file_reference"
  | "query_reference"
  | "google_file_reference"
  | "destination_reference"
  | "timezone_verification";
export type ReviewIssue = { code: ReviewIssueCode; field: string; message: string };
export type ConfigReview = { state: ReviewState; issues: ReviewIssue[] };

const digestReference = /_[0-9a-f]{12}$/;
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function isDigestReference(value: unknown): boolean {
  return typeof value === "string" && digestReference.test(value);
}

/**
 * Classify what cannot be verified from an imported draft. This deliberately
 * returns only closed messages and field identifiers, never config values.
 * It does not certify database objects, credentials, or executability.
 */
export function projectConfigReview(draft: ConfigDraft): ConfigReview {
  if (draft.origin !== "imported") return { state: "manual", issues: [] };
  const issues: ReviewIssue[] = [];
  const add = (code: ReviewIssueCode, field: string, message: string) => issues.push({ code, field, message });
  const config = draft.config;
  if (draft.kind === "tenant") {
    add("timezone_verification", "timezone", "Confirme o fuso horário na configuração que executa a carga.");
  }
  if (draft.kind === "source") {
    add("connection_reference", "connectionRef", "Confirme a conexão e as credenciais no ambiente de execução.");
    if (config.type === "api" && !config.baseUrlEnvRef) add("base_url_reference", "baseUrlEnvRef", "Associe a referência da URL base da API.");
    if (isDigestReference(config.spreadsheetRef)) add("spreadsheet_reference", "spreadsheetRef", "Associe a planilha real ao alias importado.");
    if (isDigestReference(config.fileRef)) add("file_reference", "fileRef", "Confirme a referência do arquivo de origem na máquina que executa a carga.");
    if (isDigestReference(config.queryRef)) add("query_reference", "queryRef", "Revise a consulta da fonte na máquina que executa a carga.");
    if (isDigestReference(config.googleFileRef)) add("google_file_reference", "googleFileRef", "Associe o arquivo do Google Drive ao alias importado.");
    if (isDigestReference(config.destinationRef)) add("destination_reference", "destinationRef", "Confirme o destino do arquivo na máquina que executa a carga.");
  }
  if (draft.kind === "job") {
    const api = object(config.api);
    if (config.jobType === "api" && isDigestReference(api.endpointRef)) add("endpoint_reference", "api.endpointRef", "Associe o caminho real do endpoint à referência importada.");
    if (Array.isArray(api.paramRefs) && api.paramRefs.length > 0) add("parameter_values", "api.paramRefs", "Revise os valores dos parâmetros fixos; o manifesto guardou somente os nomes.");
    if (Array.isArray(api.paramMatrixRefs) && api.paramMatrixRefs.length > 0) add("parameter_values", "api.paramMatrixRefs", "Revise os valores da matriz de parâmetros; o manifesto guardou somente os nomes.");
    if (isDigestReference(api.parentSyncRef) || isDigestReference(object(api.parentSync).endpointRef)) add("parent_endpoint_reference", "api.parentSync", "Associe o endpoint da sincronização de registros pais.");
    const load = object(config.load), incremental = object(load.incremental), full = object(load.full);
    if (isDigestReference(incremental.dateFormat)) add("date_format_reference", "load.incremental.dateFormat", "Confirme o formato de data da carga incremental.");
    if (isDigestReference(full.dateFormat)) add("date_format_reference", "load.full.dateFormat", "Confirme o formato de data da carga completa.");
    if (isDigestReference(full.dateFilterValueRef)) add("date_filter_value_reference", "load.full.dateFilterValueRef", "Confirme o valor do filtro de data da carga completa.");
  }
  return { state: issues.length ? "needs_runtime_review" : "metadata_only", issues };
}
