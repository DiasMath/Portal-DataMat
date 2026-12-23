import { createHash, timingSafeEqual } from "node:crypto";

export const INVENTORY_MAX_BYTES = 128 * 1024;
export type InventoryJob = { id: string; name: string; source: string | null; stgTable: string | null; mappingName: string | null };
export type InventoryMapping = { id: string; name: string; fieldCount: number; sourceFields: string[]; targetFields: string[] };
export type PipelineInventory = { schemaVersion: 1; source: "local_inventory_readonly"; tenantId: string; capturedAt: string; jobs: InventoryJob[]; mappings: InventoryMapping[] };
export class InventoryError extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

const idPattern = /^[A-Za-z0-9_-]{1,64}$/;
const labelPattern = /^[\p{L}\p{N} _.-]+$/u;
const sensitiveLabelPattern = /password|passwd|secret|token|credential|api_?key|auth/i;
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InventoryError(400, "Inventário inválido.");
  return value as Record<string, unknown>;
}
function exact(input: Record<string, unknown>, names: string[]) {
  if (Object.keys(input).length !== names.length || Object.keys(input).some((key) => !names.includes(key))) throw new InventoryError(400, "Inventário contém campos não permitidos.");
}
function id(value: unknown): string {
  if (typeof value !== "string" || !idPattern.test(value)) throw new InventoryError(400, "Identificador inválido.");
  return value;
}
function label(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 120 || !labelPattern.test(value) || sensitiveLabelPattern.test(value)) throw new InventoryError(400, "Nome do inventário inválido.");
  return value.trim();
}
function nullableLabel(value: unknown): string | null { return value === null ? null : label(value); }
function labels(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 200) throw new InventoryError(400, "Campos do mapping inválidos.");
  const names = value.map(label);
  if (new Set(names).size !== names.length) throw new InventoryError(400, "Campos duplicados no mapping.");
  return names;
}
export function parseInventoryTenant(value: unknown): string { return id(value); }
export function inventoryAllowedTenants(configured = process.env.PIPELINE_INVENTORY_TENANTS ?? ""): Set<string> {
  return new Set(configured.split(",").map((item) => item.trim()).filter((item) => idPattern.test(item)));
}
export function inventoryKey(tenantId: string, configured = process.env.PIPELINE_INVENTORY_AGENT_KEYS ?? ""): string | null {
  try {
    const parsed = JSON.parse(configured);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const key = (parsed as Record<string, unknown>)[tenantId];
    if (typeof key !== "string" || key.length < 32) return null;
    if (Object.entries(parsed).some(([otherTenant, otherKey]) => otherTenant !== tenantId && otherKey === key)) return null;
    return key;
  } catch { return null; }
}
export function inventoryAuthorized(received: string | null, expected: string): boolean {
  if (!received?.startsWith("Bearer ")) return false;
  const left = createHash("sha256").update(received.slice(7)).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}
export function normalizeInventory(value: unknown): PipelineInventory {
  const input = record(value);
  exact(input, ["schemaVersion", "source", "tenantId", "capturedAt", "jobs", "mappings"]);
  if (input.schemaVersion !== 1 || input.source !== "local_inventory_readonly") throw new InventoryError(400, "Origem do inventário inválida.");
  const tenantId = id(input.tenantId);
  if (typeof input.capturedAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(input.capturedAt) || !Number.isFinite(Date.parse(input.capturedAt))) throw new InventoryError(400, "Horário do inventário inválido.");
  const age = Date.now() - Date.parse(input.capturedAt);
  if (age < -300_000 || age > 30 * 24 * 60 * 60 * 1000) throw new InventoryError(400, "Horário do inventário fora da janela permitida.");
  if (!Array.isArray(input.jobs) || input.jobs.length > 200 || !Array.isArray(input.mappings) || input.mappings.length > 200) throw new InventoryError(400, "Quantidade de itens inválida.");
  const jobs = input.jobs.map((value): InventoryJob => {
    const row = record(value); exact(row, ["id", "name", "source", "stgTable", "mappingName"]);
    return { id: id(row.id), name: label(row.name), source: nullableLabel(row.source), stgTable: nullableLabel(row.stgTable), mappingName: nullableLabel(row.mappingName) };
  });
  const mappings = input.mappings.map((value): InventoryMapping => {
    const row = record(value); exact(row, ["id", "name", "fieldCount", "sourceFields", "targetFields"]);
    const sourceFields = labels(row.sourceFields);
    const targetFields = labels(row.targetFields);
    if (!Number.isSafeInteger(row.fieldCount) || (row.fieldCount as number) < Math.max(sourceFields.length, targetFields.length) || (row.fieldCount as number) > 200) throw new InventoryError(400, "Contagem de campos inválida.");
    return { id: id(row.id), name: label(row.name), fieldCount: row.fieldCount as number, sourceFields, targetFields };
  });
  if (new Set(jobs.map((item) => item.id)).size !== jobs.length || new Set(mappings.map((item) => item.id)).size !== mappings.length) throw new InventoryError(400, "IDs duplicados no inventário.");
  return { schemaVersion: 1, source: "local_inventory_readonly", tenantId, capturedAt: input.capturedAt, jobs, mappings };
}
export function inventoryDigest(value: PipelineInventory): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
export function inventoryStatus(capturedAt: string | null, now = Date.now()): "available" | "stale" | "unavailable" {
  if (!capturedAt || !Number.isFinite(Date.parse(capturedAt))) return "unavailable";
  return now - Date.parse(capturedAt) <= 24 * 60 * 60 * 1000 ? "available" : "stale";
}
