export const CONFIG_DRAFT_MAX_ITEMS = 200;
export const CONFIG_DRAFT_MAX_FIELDS = 100;
export type ConfigDraftKind = "tenant" | "source" | "job" | "mapping";
export type ConfigDraftInput = { tenantId: string; kind: ConfigDraftKind; name: string; config: Record<string, unknown> };
export type ConfigDraft = ConfigDraftInput & { id: string; revision: number; createdAt: string; updatedAt: string; origin?: "manual" | "imported" };
export class ConfigDraftError extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
const idPattern = /^[A-Za-z0-9_-]{1,64}$/;
const labelPattern = /^[\p{L}\p{N} _.-]+$/u;
const kinds = new Set<ConfigDraftKind>(["tenant", "source", "job", "mapping"]);
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ConfigDraftError(400, "Rascunho inválido.");
  return value as Record<string, unknown>;
}
function exact(input: Record<string, unknown>, names: readonly string[]) {
  if (Object.keys(input).length !== names.length || Object.keys(input).some((key) => !names.includes(key))) throw new ConfigDraftError(400, "Campos não permitidos no rascunho.");
}
function keys(input: Record<string, unknown>, required: readonly string[], optional: readonly string[]) {
  if (required.some((key) => !(key in input)) || Object.keys(input).some((key) => !required.includes(key) && !optional.includes(key))) throw new ConfigDraftError(400, "Campos não permitidos no rascunho.");
}
function label(value: unknown, max = 120): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || !labelPattern.test(value) || /[A-Za-z0-9_-]{48,}/.test(value) || /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) throw new ConfigDraftError(400, "Nome ou referência inválida; use apenas um alias, sem credencial.");
  return value.trim();
}
function oneOf(value: unknown, values: readonly string[]): string {
  if (typeof value !== "string" || !values.includes(value)) throw new ConfigDraftError(400, "Opção do rascunho inválida.");
  return value;
}
function alias(value: unknown): string { return label(value, 120); }
function optionalAlias(input: Record<string, unknown>, key: string, out: Record<string, unknown>, target = key) {
  if (key in input) out[target] = alias(input[key]);
}
function optionalChoice(input: Record<string, unknown>, key: string, values: readonly string[], out: Record<string, unknown>) {
  if (key in input) out[key] = oneOf(input[key], values);
}
function optionalBool(input: Record<string, unknown>, key: string, out: Record<string, unknown>) {
  if (!(key in input)) return;
  if (typeof input[key] !== "boolean") throw new ConfigDraftError(400, `Campo ${key} inválido.`);
  out[key] = input[key];
}
function optionalInt(input: Record<string, unknown>, key: string, out: Record<string, unknown>, min: number, max: number) {
  if (!(key in input)) return;
  const value = input[key];
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) throw new ConfigDraftError(400, `Campo ${key} inválido.`);
  out[key] = value;
}
function aliasList(value: unknown, max = CONFIG_DRAFT_MAX_FIELDS): string[] {
  if (!Array.isArray(value) || value.length > max) throw new ConfigDraftError(400, "Lista de referências inválida.");
  const result = value.map(alias);
  if (new Set(result.map((item) => item.normalize("NFKC").toLocaleLowerCase("pt-BR"))).size !== result.length) throw new ConfigDraftError(400, "Referência duplicada.");
  return result;
}
function parameterList(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > CONFIG_DRAFT_MAX_FIELDS) throw new ConfigDraftError(400, "Lista de parâmetros inválida.");
  const result = value.map((entry) => {
    if (typeof entry !== "string" || entry.length > 120 || !/^[\p{L}\p{N}_.-]+(?:\[\])?$/u.test(entry)) throw new ConfigDraftError(400, "Nome de parâmetro inválido.");
    return entry;
  });
  if (new Set(result.map((item) => item.normalize("NFKC").toLocaleLowerCase("pt-BR"))).size !== result.length) throw new ConfigDraftError(400, "Parâmetro duplicado.");
  return result;
}
function optionalAliasList(input: Record<string, unknown>, key: string, out: Record<string, unknown>) {
  if (key in input) out[key] = aliasList(input[key]);
}
function fieldPairs(value: unknown, max = CONFIG_DRAFT_MAX_FIELDS): Array<{source: string; target: string}> {
  if (!Array.isArray(value) || value.length > max) throw new ConfigDraftError(400, "Quantidade de campos inválida.");
  const targets = new Set<string>();
  return value.map((item) => {
    const pair = record(item); exact(pair, ["source", "target"]);
    const source = alias(pair.source), target = alias(pair.target);
    const key = target.normalize("NFKC").toLocaleLowerCase("pt-BR");
    if (targets.has(key)) throw new ConfigDraftError(400, "Campo de destino duplicado.");
    targets.add(key);
    return { source, target };
  });
}
function normalizePaging(value: unknown): Record<string, unknown> {
  const input = record(value); keys(input, ["mode"], ["pageParam", "sizeParam", "size", "startPage"]);
  const out: Record<string, unknown> = { mode: oneOf(input.mode, ["page", "offset", "cursor", "none"]) };
  optionalAlias(input, "pageParam", out); optionalAlias(input, "sizeParam", out);
  optionalInt(input, "size", out, 1, 10000); optionalInt(input, "startPage", out, 0, 1000000);
  return out;
}
function normalizeApi(value: unknown): Record<string, unknown> {
  const input = record(value);
  keys(input, [], ["endpointRef", "paging", "dataPathRef", "detailDataPathRef", "enrichById", "enrichmentStrategy", "requestsPerMinute", "enrichmentRequestsPerMinute", "delayBetweenPagesMs", "maxPasses", "idKey", "paramRefs", "paramMatrixRefs", "paramSequenceRef", "parentSyncRef", "parentSync"]);
  const out: Record<string, unknown> = {};
  for (const key of ["endpointRef", "dataPathRef", "detailDataPathRef", "idKey", "paramSequenceRef", "parentSyncRef"]) optionalAlias(input, key, out);
  if ("paging" in input) out.paging = normalizePaging(input.paging);
  optionalBool(input, "enrichById", out);
  optionalChoice(input, "enrichmentStrategy", ["sequential", "concurrent"], out);
  optionalInt(input, "requestsPerMinute", out, 1, 100000);
  optionalInt(input, "enrichmentRequestsPerMinute", out, 1, 100000);
  optionalInt(input, "delayBetweenPagesMs", out, 0, 3600000);
  optionalInt(input, "maxPasses", out, 1, 10000);
  if ("paramRefs" in input) out.paramRefs = parameterList(input.paramRefs);
  if ("paramMatrixRefs" in input) out.paramMatrixRefs = parameterList(input.paramMatrixRefs);
  if ("parentSync" in input) {
    const part = record(input.parentSync); keys(part, ["endpointRef", "urlParamField"], ["dataPathRef", "chunkSize", "injectAs", "paramName"]);
    const parent: Record<string, unknown> = { endpointRef: alias(part.endpointRef), urlParamField: alias(part.urlParamField) };
    optionalAlias(part, "dataPathRef", parent); optionalAlias(part, "paramName", parent);
    optionalInt(part, "chunkSize", parent, 1, 100000);
    optionalChoice(part, "injectAs", ["url", "param"], parent);
    out.parentSync = parent;
  }
  return out;
}
function normalizeLoad(value: unknown): Record<string, unknown> {
  const input = record(value);
  keys(input, [], ["mergeMode", "deleteInsert", "minRows", "parallel", "incremental", "full"]);
  const out: Record<string, unknown> = {};
  optionalChoice(input, "mergeMode", ["legacy", "iodku"], out);
  optionalBool(input, "deleteInsert", out); optionalBool(input, "parallel", out);
  optionalInt(input, "minRows", out, 0, 1000000000);
  if ("incremental" in input) {
    const part = record(input.incremental); keys(part, [], ["enabled", "daysToLoad", "dateParamStart", "dateParamEnd", "dateFormat"]);
    const normalized: Record<string, unknown> = {};
    optionalBool(part, "enabled", normalized); optionalInt(part, "daysToLoad", normalized, 1, 10000);
    for (const key of ["dateParamStart", "dateParamEnd", "dateFormat"]) optionalAlias(part, key, normalized);
    out.incremental = normalized;
  }
  if ("full" in input) {
    const part = record(input.full); keys(part, [], ["years", "weekday", "dateParamStart", "dateParamEnd", "dateFormat", "dateFilterParam", "dateFilterValueRef", "deleteInsert"]);
    const normalized: Record<string, unknown> = {};
    if ("years" in part) {
      if (!Array.isArray(part.years) || part.years.length < 1 || part.years.length > 50 || part.years.some((year) => !Number.isSafeInteger(year) || year < 2000 || year > 2200) || new Set(part.years).size !== part.years.length) throw new ConfigDraftError(400, "Lista de anos inválida.");
      normalized.years = part.years;
    }
    optionalInt(part, "weekday", normalized, 1, 7); optionalBool(part, "deleteInsert", normalized);
    for (const key of ["dateParamStart", "dateParamEnd", "dateFormat", "dateFilterParam", "dateFilterValueRef"]) optionalAlias(part, key, normalized);
    out.full = normalized;
  }
  return out;
}
export function parseConfigDraftId(value: unknown): string {
  if (typeof value !== "string" || !idPattern.test(value)) throw new ConfigDraftError(400, "ID do rascunho inválido.");
  return value;
}
export function parseConfigDraftKind(value: unknown): ConfigDraftKind {
  if (typeof value !== "string" || !kinds.has(value as ConfigDraftKind)) throw new ConfigDraftError(400, "Tipo de rascunho inválido.");
  return value as ConfigDraftKind;
}
export function normalizeConfigDraft(value: unknown): ConfigDraftInput {
  const input = record(value);
  exact(input, ["tenantId", "kind", "name", "config"]);
  const tenantId = parseConfigDraftId(input.tenantId);
  const kind = parseConfigDraftKind(input.kind);
  const name = label(input.name, 100);
  const config = record(input.config);
  let normalized: Record<string, unknown>;
  switch (kind) {
    case "tenant": {
      keys(config, ["displayName", "timezone"], ["databaseRef", "ingest", "workersPerClient"]);
      const timezone = config.timezone;
      if (typeof timezone !== "string" || timezone.length > 64 || !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z_]+)+)$/.test(timezone)) throw new ConfigDraftError(400, "Fuso horário IANA inválido.");
      try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); }
      catch { throw new ConfigDraftError(400, "Fuso horário IANA inválido."); }
      normalized = { displayName: label(config.displayName), timezone };
      optionalAlias(config, "databaseRef", normalized);
      optionalInt(config, "workersPerClient", normalized, 1, 128);
      if ("ingest" in config) {
        const part = record(config.ingest); keys(part, [], ["ifExists", "chunksize", "method"]);
        const ingest: Record<string, unknown> = {};
        optionalChoice(part, "ifExists", ["append", "replace", "fail"], ingest);
        optionalInt(part, "chunksize", ingest, 1, 1000000);
        optionalChoice(part, "method", ["multi", "single"], ingest);
        normalized.ingest = ingest;
      }
      break;
    }
    case "source":
      keys(config, ["type", "connectionRef", "objectRef"], ["authKind", "authRef", "baseUrlEnvRef", "fileRef", "queryRef", "spreadsheetRef", "sheetRef", "sheetRangeRef", "googleFileRef", "destinationRef", "delimiter"]);
      normalized = { type: oneOf(config.type, ["api", "database", "file", "google_sheets", "google_drive"]), connectionRef: alias(config.connectionRef), objectRef: alias(config.objectRef) };
      optionalChoice(config, "authKind", ["none", "oauth2_generic", "oauth2_client_credentials", "api_key", "basic_auth", "service_account"], normalized);
      for (const key of ["authRef", "baseUrlEnvRef", "fileRef", "queryRef", "spreadsheetRef", "sheetRef", "sheetRangeRef", "googleFileRef", "destinationRef"]) optionalAlias(config, key, normalized);
      if ("delimiter" in config) {
        if (typeof config.delimiter !== "string" || config.delimiter.length !== 1 || /[\r\n\0]/.test(config.delimiter)) throw new ConfigDraftError(400, "Delimitador inválido.");
        normalized.delimiter = config.delimiter;
      }
      break;
    case "job":
      keys(config, ["mode", "sourceRef", "mappingRef", "stgTable"], ["jobType", "dbNameRef", "table", "api", "load"]);
      normalized = { mode: oneOf(config.mode, ["full", "incremental", "preview"]), sourceRef: alias(config.sourceRef), mappingRef: alias(config.mappingRef), stgTable: alias(config.stgTable) };
      optionalChoice(config, "jobType", ["api", "file", "db", "google_sheets", "google_drive"], normalized);
      optionalAlias(config, "dbNameRef", normalized); optionalAlias(config, "table", normalized);
      if ("api" in config) normalized.api = normalizeApi(config.api);
      if ("load" in config) normalized.load = normalizeLoad(config.load);
      if (normalized.jobType !== "file" && normalized.jobType !== "db" && (normalized.load as Record<string, unknown> | undefined)?.parallel === true) throw new ConfigDraftError(400, "Execução paralela só é suportada para jobs file ou db.");
      break;
    case "mapping": {
      keys(config, ["fields"], ["keyCols", "compareCols", "validationRules", "recordPathRef", "metaCols", "metaPrefix", "inheritFromParent", "dateCol", "lineNumberColumn", "lineNumberStart", "lineNumberParentCol"]);
      if (!Array.isArray(config.fields) || config.fields.length < 1 || config.fields.length > CONFIG_DRAFT_MAX_FIELDS) throw new ConfigDraftError(400, "Quantidade de campos inválida.");
      normalized = { fields: fieldPairs(config.fields) };
      optionalAliasList(config, "keyCols", normalized); optionalAliasList(config, "compareCols", normalized); optionalAliasList(config, "metaCols", normalized);
      for (const key of ["recordPathRef", "metaPrefix", "dateCol", "lineNumberColumn", "lineNumberParentCol"]) optionalAlias(config, key, normalized);
      optionalInt(config, "lineNumberStart", normalized, 0, 1000000);
      if ("inheritFromParent" in config) normalized.inheritFromParent = fieldPairs(config.inheritFromParent);
      if ("validationRules" in config) {
        if (!Array.isArray(config.validationRules) || config.validationRules.length > CONFIG_DRAFT_MAX_FIELDS) throw new ConfigDraftError(400, "Regras de validação inválidas.");
        normalized.validationRules = config.validationRules.map((value) => {
          const rule = record(value); keys(rule, ["field"], ["nullable", "unique"]);
          const out: Record<string, unknown> = { field: alias(rule.field) };
          optionalBool(rule, "nullable", out); optionalBool(rule, "unique", out);
          return out;
        });
      }
      break;
    }
  }
  return { tenantId, kind, name, config: normalized };
}

export function storedConfigDraft(id: string, data: Record<string, unknown>): ConfigDraft {
  const input = normalizeConfigDraft({ tenantId: data.tenantId, kind: data.kind, name: data.name, config: data.config });
  if (!Number.isSafeInteger(data.revision) || (data.revision as number) < 1 || typeof data.createdAt !== "string" || typeof data.updatedAt !== "string") throw new ConfigDraftError(503, "Rascunho armazenado inválido.");
  return { ...input, id, revision: data.revision as number, createdAt: data.createdAt, updatedAt: data.updatedAt, origin: typeof data.importDigest === "string" ? "imported" : "manual" };
}
