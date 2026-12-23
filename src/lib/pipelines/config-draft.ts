export const CONFIG_DRAFT_MAX_ITEMS = 200;
export const CONFIG_DRAFT_MAX_FIELDS = 100;
export type ConfigDraftKind = "tenant" | "source" | "job" | "mapping";
export type ConfigDraftInput = { tenantId: string; kind: ConfigDraftKind; name: string; config: Record<string, unknown> };
export type ConfigDraft = ConfigDraftInput & { id: string; revision: number; createdAt: string; updatedAt: string };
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
function label(value: unknown, max = 120): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || !labelPattern.test(value) || /[A-Za-z0-9_-]{48,}/.test(value) || /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) throw new ConfigDraftError(400, "Nome ou referência inválida; use apenas um alias, sem credencial.");
  return value.trim();
}
function oneOf(value: unknown, values: readonly string[]): string {
  if (typeof value !== "string" || !values.includes(value)) throw new ConfigDraftError(400, "Opção do rascunho inválida.");
  return value;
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
      exact(config, ["displayName", "timezone"]);
      const timezone = config.timezone;
      if (typeof timezone !== "string" || timezone.length > 64 || !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z_]+)+)$/.test(timezone)) throw new ConfigDraftError(400, "Fuso horário IANA inválido.");
      try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); }
      catch { throw new ConfigDraftError(400, "Fuso horário IANA inválido."); }
      normalized = { displayName: label(config.displayName), timezone };
      break;
    }
    case "source":
      exact(config, ["type", "connectionRef", "objectRef"]);
      normalized = { type: oneOf(config.type, ["api", "database", "file"]), connectionRef: label(config.connectionRef), objectRef: label(config.objectRef) };
      break;
    case "job":
      exact(config, ["mode", "sourceRef", "mappingRef", "stgTable"]);
      normalized = { mode: oneOf(config.mode, ["full", "incremental", "preview"]), sourceRef: label(config.sourceRef), mappingRef: label(config.mappingRef), stgTable: label(config.stgTable) };
      break;
    case "mapping": {
      exact(config, ["fields"]);
      if (!Array.isArray(config.fields) || config.fields.length < 1 || config.fields.length > CONFIG_DRAFT_MAX_FIELDS) throw new ConfigDraftError(400, "Quantidade de campos inválida.");
      const targets = new Set<string>();
      const fields = config.fields.map((value) => {
        const field = record(value); exact(field, ["source", "target"]);
        const source = label(field.source), target = label(field.target);
        const key = target.normalize("NFKC").toLocaleLowerCase("pt-BR");
        if (targets.has(key)) throw new ConfigDraftError(400, "Campo de destino duplicado.");
        targets.add(key);
        return { source, target };
      });
      normalized = { fields };
      break;
    }
  }
  return { tenantId, kind, name, config: normalized };
}

export function storedConfigDraft(id: string, data: Record<string, unknown>): ConfigDraft {
  const input = normalizeConfigDraft({ tenantId: data.tenantId, kind: data.kind, name: data.name, config: data.config });
  if (!Number.isSafeInteger(data.revision) || (data.revision as number) < 1 || typeof data.createdAt !== "string" || typeof data.updatedAt !== "string") throw new ConfigDraftError(503, "Rascunho armazenado inválido.");
  return { ...input, id, revision: data.revision as number, createdAt: data.createdAt, updatedAt: data.updatedAt };
}
