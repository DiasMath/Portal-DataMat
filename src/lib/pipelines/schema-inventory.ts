import { createHash, timingSafeEqual } from "node:crypto";

export const SCHEMA_MAX_BYTES = 128 * 1024;
export const SCHEMA_MAX_TABLES = 200;
export const SCHEMA_MAX_COLUMNS_PER_TABLE = 200;
export const SCHEMA_MAX_COLUMNS_TOTAL = 3000;

export type SchemaColumn = { name: string; type: string; nullable: boolean; ordinal: number };
export type SchemaTable = { schema: string; name: string; columns: SchemaColumn[] };
export type PipelineSchemaInventory = {
  schemaVersion: 1;
  source: "mysql_information_schema_readonly";
  tenantId: string;
  capturedAt: string;
  tables: SchemaTable[];
};
export type SchemaView = {
  tenantId: string;
  status: "available" | "stale" | "unavailable";
  observedAt: string | null;
  tables: SchemaTable[];
};
export class SchemaInventoryError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const tenantPattern = /^[A-Za-z0-9_-]{1,64}$/;
const sqlIdentifierPattern = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// DATA_TYPE from MySQL information_schema, not COLUMN_TYPE (which may include enum values).
const mysqlTypes = new Set([
  "bigint", "binary", "bit", "blob", "char", "date", "datetime", "decimal", "double", "enum", "float", "geometry",
  "geometrycollection", "int", "integer", "json", "linestring", "longblob", "longtext", "mediumblob", "mediumint",
  "mediumtext", "multilinestring", "multipoint", "multipolygon", "numeric", "point", "polygon", "real", "set",
  "smallint", "text", "time", "timestamp", "tinyblob", "tinyint", "tinytext", "varbinary", "varchar", "year",
]);
const isoUtc = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const maxAgeMs = 30 * 24 * 60 * 60 * 1000;
const staleAfterMs = 24 * 60 * 60 * 1000;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new SchemaInventoryError(400, "Snapshot de schema inválido.");
  return value as Record<string, unknown>;
}
function exact(input: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(input).length !== keys.length || Object.keys(input).some((key) => !keys.includes(key))) {
    throw new SchemaInventoryError(400, "Snapshot de schema contém campos não permitidos.");
  }
}
function tenant(value: unknown): string {
  if (typeof value !== "string" || !tenantPattern.test(value)) throw new SchemaInventoryError(400, "Identificador do cliente inválido.");
  return value;
}
function sqlIdentifier(value: unknown): string {
  if (typeof value !== "string" || !sqlIdentifierPattern.test(value)) throw new SchemaInventoryError(400, "Identificador de schema inválido.");
  return value;
}
function columnType(value: unknown): string {
  if (typeof value !== "string" || !mysqlTypes.has(value.toLowerCase())) throw new SchemaInventoryError(400, "Tipo de coluna inválido.");
  return value.toLowerCase();
}
function identity(...parts: string[]): string { return parts.map((part) => part.toLowerCase()).join("\u0000"); }

export function parseSchemaTenant(value: unknown): string { return tenant(value); }
export function schemaAllowedTenants(configured = process.env.PIPELINE_SCHEMA_TENANTS ?? ""): Set<string> {
  return new Set(configured.split(",").map((value) => value.trim()).filter((value) => tenantPattern.test(value)));
}
export function schemaAgentKey(tenantId: string, configured = process.env.PIPELINE_SCHEMA_AGENT_KEYS ?? ""): string | null {
  try {
    const parsed = JSON.parse(configured);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const value = (parsed as Record<string, unknown>)[tenantId];
    if (typeof value !== "string" || value.length < 32) return null;
    if (Object.entries(parsed).some(([otherTenant, otherKey]) => otherTenant !== tenantId && otherKey === value)) return null;
    return value;
  } catch { return null; }
}
export function schemaAuthorized(received: string | null, expected: string): boolean {
  if (!received?.startsWith("Bearer ")) return false;
  const left = createHash("sha256").update(received.slice(7)).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}
export function normalizeSchemaInventory(value: unknown, now = Date.now(), enforceFreshness = true): PipelineSchemaInventory {
  const input = record(value);
  exact(input, ["schemaVersion", "source", "tenantId", "capturedAt", "tables"]);
  if (input.schemaVersion !== 1 || input.source !== "mysql_information_schema_readonly") throw new SchemaInventoryError(400, "Origem do schema inválida.");
  const tenantId = tenant(input.tenantId);
  if (typeof input.capturedAt !== "string" || !isoUtc.test(input.capturedAt) || !Number.isFinite(Date.parse(input.capturedAt))) throw new SchemaInventoryError(400, "Horário do schema inválido.");
  const age = now - Date.parse(input.capturedAt);
  if (age < -300_000 || enforceFreshness && age > maxAgeMs) throw new SchemaInventoryError(400, "Horário do schema fora da janela permitida.");
  if (!Array.isArray(input.tables) || input.tables.length < 1 || input.tables.length > SCHEMA_MAX_TABLES) throw new SchemaInventoryError(400, "Quantidade de tabelas inválida.");
  let columnCount = 0;
  const tableNames = new Set<string>();
  const tables = input.tables.map((raw): SchemaTable => {
    const row = record(raw);
    exact(row, ["schema", "name", "columns"]);
    const schema = sqlIdentifier(row.schema);
    const name = sqlIdentifier(row.name);
    const tableKey = identity(schema, name);
    if (tableNames.has(tableKey)) throw new SchemaInventoryError(400, "Tabela duplicada no schema.");
    tableNames.add(tableKey);
    if (!Array.isArray(row.columns) || row.columns.length < 1 || row.columns.length > SCHEMA_MAX_COLUMNS_PER_TABLE) throw new SchemaInventoryError(400, "Quantidade de colunas inválida.");
    columnCount += row.columns.length;
    if (columnCount > SCHEMA_MAX_COLUMNS_TOTAL) throw new SchemaInventoryError(400, "Limite total de colunas excedido.");
    const columnNames = new Set<string>();
    const columns = row.columns.map((rawColumn, index): SchemaColumn => {
      const column = record(rawColumn);
      exact(column, ["name", "type", "nullable", "ordinal"]);
      const columnName = sqlIdentifier(column.name);
      const columnKey = identity(columnName);
      if (columnNames.has(columnKey)) throw new SchemaInventoryError(400, "Coluna duplicada no schema.");
      columnNames.add(columnKey);
      if (typeof column.nullable !== "boolean" || column.ordinal !== index + 1) throw new SchemaInventoryError(400, "Metadados de coluna inválidos.");
      return { name: columnName, type: columnType(column.type), nullable: column.nullable, ordinal: index + 1 };
    });
    return { schema, name, columns };
  });
  return { schemaVersion: 1, source: "mysql_information_schema_readonly", tenantId, capturedAt: input.capturedAt, tables };
}
export function schemaDigest(value: PipelineSchemaInventory): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
export function schemaStatus(capturedAt: string | null, now = Date.now()): SchemaView["status"] {
  if (!capturedAt || !Number.isFinite(Date.parse(capturedAt))) return "unavailable";
  return now - Date.parse(capturedAt) <= staleAfterMs ? "available" : "stale";
}
export function schemaUnavailable(tenantId: string): SchemaView { return { tenantId, status: "unavailable", observedAt: null, tables: [] }; }
