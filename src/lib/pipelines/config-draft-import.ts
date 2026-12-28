import { createHash } from "node:crypto";
import { ConfigDraftError, normalizeConfigDraft, type ConfigDraftInput } from "./config-draft.ts";

export const CONFIG_DRAFT_IMPORT_MAX_ITEMS = 100;
export type ImportInput = { tenantId: string; dryRun: boolean; items: ConfigDraftInput[] };

function identity(input: ConfigDraftInput): string {
  return `${input.tenantId}\u0000${input.kind}\u0000${input.name.normalize("NFKC").toLocaleLowerCase("pt-BR")}`;
}
export function configDraftImportId(input: ConfigDraftInput): string {
  return `import_${createHash("sha256").update(identity(input)).digest("hex").slice(0, 40)}`;
}
export function configDraftImportDigest(input: ConfigDraftInput): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}
export function normalizeConfigDraftImport(value: unknown): ImportInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ConfigDraftError(400, "Importação inválida.");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).length !== 3 || !["tenantId", "dryRun", "items"].every((key) => key in input)) throw new ConfigDraftError(400, "Campos não permitidos na importação.");
  if (typeof input.dryRun !== "boolean") throw new ConfigDraftError(400, "dryRun inválido.");
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > CONFIG_DRAFT_IMPORT_MAX_ITEMS) throw new ConfigDraftError(400, "Quantidade de itens inválida.");
  const items = input.items.map((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ConfigDraftError(400, "Item de importação inválido.");
    const item = raw as Record<string, unknown>;
    if (Object.keys(item).length !== 3 || !["kind", "name", "config"].every((key) => key in item)) throw new ConfigDraftError(400, "Campos não permitidos no item.");
    const normalized = normalizeConfigDraft({ tenantId: input.tenantId, ...item });
    if (normalized.tenantId !== input.tenantId) throw new ConfigDraftError(400, "Tenant divergente na importação.");
    return normalized;
  });
  const ids = items.map(identity);
  if (new Set(ids).size !== ids.length) throw new ConfigDraftError(400, "Item duplicado na importação.");
  return { tenantId: items[0].tenantId, dryRun: input.dryRun, items };
}
