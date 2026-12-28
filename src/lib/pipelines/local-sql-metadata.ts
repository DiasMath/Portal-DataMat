import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { normalizeConfigDraft, type ConfigDraftInput } from "./config-draft.ts";
import { normalizeSchemaInventory, type SchemaColumn } from "./schema-inventory.ts";
import { normalizeSourceObservation, type SourceObservation } from "./source-prevalidation.ts";

export type LocalSqlMetadata = {
  schemaVersion: 1; tenantId: string; sourceName: string; connectionRef: string;
  sourceType: "database"; evidence: "sql_table_metadata"; capturedAt: string; complete: false;
  table: { schema: string; name: string }; columns: SchemaColumn[];
  observation: SourceObservation;
};
export class LocalSqlMetadataError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export type LocalSqlMetadataConfig = { python: string; worker: string; env: NodeJS.ProcessEnv };
const tableRef = /^([A-Za-z_][A-Za-z0-9_]{0,63})\.([A-Za-z_][A-Za-z0-9_]{0,63})$/;

export function parseSqlSourceDraft(value: unknown): ConfigDraftInput & { kind: "source" } {
  const draft = normalizeConfigDraft(value);
  if (draft.kind !== "source" || draft.config.type !== "database" || draft.config.queryRef !== undefined
      || typeof draft.config.objectRef !== "string" || !tableRef.test(draft.config.objectRef)
      || typeof draft.config.connectionRef !== "string") {
    throw new LocalSqlMetadataError(422, "A fonte SQL precisa apontar para uma tabela schema.table, sem query arbitrária.");
  }
  return draft as ConfigDraftInput & { kind: "source" };
}

export function validateLocalSqlMetadata(value: unknown, draft: ConfigDraftInput & { kind: "source" }): LocalSqlMetadata {
  const invalid = () => new LocalSqlMetadataError(502, "Metadados SQL inválidos.");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).sort().join(",") !== "capturedAt,columns,complete,connectionRef,evidence,schemaVersion,sourceName,sourceType,table,tenantId") throw invalid();
  const match = tableRef.exec(String(draft.config.objectRef));
  if (!match || raw.schemaVersion !== 1 || raw.tenantId !== draft.tenantId || raw.sourceName !== draft.name
      || raw.connectionRef !== draft.config.connectionRef || raw.sourceType !== "database"
      || raw.evidence !== "sql_table_metadata" || raw.complete !== false
      || !raw.table || typeof raw.table !== "object" || Array.isArray(raw.table)) throw invalid();
  const table = raw.table as Record<string, unknown>;
  if (Object.keys(table).sort().join(",") !== "name,schema" || table.schema !== match[1] || table.name !== match[2]) throw invalid();
  let inventory;
  try {
    inventory = normalizeSchemaInventory({
      schemaVersion: 1, source: "mysql_information_schema_readonly", tenantId: draft.tenantId,
      capturedAt: raw.capturedAt, tables: [{ schema: table.schema, name: table.name, columns: raw.columns }],
    });
  } catch { throw invalid(); }
  const columns = inventory.tables[0].columns;
  let observation: SourceObservation;
  try {
    observation = normalizeSourceObservation({
      schemaVersion: 1, tenantId: draft.tenantId, sourceName: draft.name, sourceType: "database",
      evidence: "sql_table_metadata", capturedAt: inventory.capturedAt,
      fields: columns.map((column) => column.name), complete: false,
    });
  } catch { throw invalid(); }
  return { schemaVersion: 1, tenantId: draft.tenantId, sourceName: draft.name,
    connectionRef: String(draft.config.connectionRef), sourceType: "database", evidence: "sql_table_metadata",
    capturedAt: inventory.capturedAt, complete: false, table: { schema: match[1], name: match[2] }, columns, observation };
}

/** An explicit, separate read-only credential is required. No _PY env fallback. */
export function localSqlMetadataConfig(env: NodeJS.ProcessEnv = process.env): LocalSqlMetadataConfig | null {
  if (env.NODE_ENV !== "development" || env.PIPELINE_SQL_SOURCE_METADATA_ENABLED !== "yes") return null;
  const root = env.PIPELINE_LOCAL_PREVIEW_ROOT;
  if (!root || !isAbsolute(root) || !env.PIPELINE_SQL_SOURCE_ALLOWLIST
      || !env.PIPELINE_SQL_SOURCE_RO_HOST || !env.PIPELINE_SQL_SOURCE_RO_USER || !env.PIPELINE_SQL_SOURCE_RO_PASSWORD) return null;
  const canonical = resolve(root);
  const python = process.platform === "win32" ? join(canonical, ".venv", "Scripts", "python.exe") : join(canonical, ".venv", "bin", "python");
  const worker = join(process.cwd(), "tools", "pipelines-agent", "local_sql_source_metadata.py");
  if (!existsSync(python) || !existsSync(worker)) return null;
  return { python, worker, env: {
    NODE_ENV: "development", PATH: env.PATH, Path: env.Path, SystemRoot: env.SystemRoot,
    SYSTEMROOT: env.SYSTEMROOT, PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1", PYTHONIOENCODING: "utf-8",
    PIPELINE_SQL_SOURCE_ALLOWLIST: env.PIPELINE_SQL_SOURCE_ALLOWLIST,
    PIPELINE_SQL_SOURCE_RO_HOST: env.PIPELINE_SQL_SOURCE_RO_HOST,
    PIPELINE_SQL_SOURCE_RO_PORT: env.PIPELINE_SQL_SOURCE_RO_PORT,
    PIPELINE_SQL_SOURCE_RO_USER: env.PIPELINE_SQL_SOURCE_RO_USER,
    PIPELINE_SQL_SOURCE_RO_PASSWORD: env.PIPELINE_SQL_SOURCE_RO_PASSWORD,
    PIPELINE_SQL_SOURCE_RO_SSL_CA: env.PIPELINE_SQL_SOURCE_RO_SSL_CA,
  } };
}

export async function readLocalSqlMetadata(value: unknown, config: LocalSqlMetadataConfig): Promise<LocalSqlMetadata> {
  const draft = parseSqlSourceDraft(value);
  const input = JSON.stringify({ tenantId: draft.tenantId, kind: "source", name: draft.name,
    config: { type: "database", connectionRef: draft.config.connectionRef, objectRef: draft.config.objectRef } });
  if (Buffer.byteLength(input, "utf8") > 4096) throw new LocalSqlMetadataError(413, "Fonte SQL muito grande.");
  const stdout = await new Promise<string>((resolveOutput, reject) => {
    const child = spawn(config.python, [config.worker, "--connect"], {
      cwd: process.cwd(), env: config.env, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
    });
    let output = "";
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolveOutput(output);
    };
    const timer = setTimeout(() => { child.kill(); finish(new LocalSqlMetadataError(503, "Leitura SQL excedeu o tempo.")); }, 15_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { output += chunk; if (Buffer.byteLength(output, "utf8") > 128 * 1024) { child.kill(); finish(new LocalSqlMetadataError(502, "Metadados SQL excederam o limite.")); } });
    child.stdin.on("error", () => { child.kill(); finish(new LocalSqlMetadataError(503, "Não foi possível enviar a fonte ao leitor SQL.")); });
    child.on("error", () => finish(new LocalSqlMetadataError(503, "Leitor SQL indisponível.")));
    child.on("close", (code) => { if (code === 0) finish(); else finish(new LocalSqlMetadataError(502, "Metadados SQL indisponíveis para esta fonte.")); });
    child.stdin.end(input);
  });
  let output: unknown;
  try { output = JSON.parse(stdout); } catch { throw new LocalSqlMetadataError(502, "Resposta SQL inválida."); }
  return validateLocalSqlMetadata(output, draft);
}
