import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { inventoryDigest, normalizeInventory, type PipelineInventory } from "./inventory.ts";
import { normalizeSchemaInventory, type PipelineSchemaInventory } from "./schema-inventory.ts";

export class LocalStgSchemaError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export type LocalStgSchemaConfig = { tenantId: string; schema: string; python: string; worker: string; env: NodeJS.ProcessEnv; identity: string };
const id = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const tenantIdPattern = /^[A-Za-z0-9_-]{1,64}$/;
const memoryKey = randomBytes(32);
const memory = globalThis as typeof globalThis & {
  __pipelineLocalStgSchema?: Map<string, { identity: string; expiresAt: number; snapshot: PipelineSchemaInventory }>;
  __pipelineLocalStgReads?: Set<string>;
};
const snapshots = memory.__pipelineLocalStgSchema ?? (memory.__pipelineLocalStgSchema = new Map());
const reads = memory.__pipelineLocalStgReads ?? (memory.__pipelineLocalStgReads = new Set());
const MAX_TABLES = 200;
const TTL_MS = 15 * 60_000;

export function localStgSchemaConfig(tenantId: string, env: NodeJS.ProcessEnv = process.env): LocalStgSchemaConfig | null {
  if (!tenantIdPattern.test(tenantId) || env.NODE_ENV !== "development" || env.PIPELINE_LOCAL_STG_SCHEMA_ENABLED !== "yes") return null;
  let mapping: unknown;
  try { mapping = JSON.parse(env.PIPELINE_LOCAL_STG_SCHEMAS ?? ""); } catch { return null; }
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) return null;
  if (!Object.prototype.hasOwnProperty.call(mapping, tenantId)) return null;
  const schema = (mapping as Record<string, unknown>)[tenantId];
  if (typeof schema !== "string" || !id.test(schema)) return null;
  const root = env.PIPELINE_LOCAL_PREVIEW_ROOT;
  if (!root || !isAbsolute(root) || !env.PIPELINE_SQL_SOURCE_RO_HOST || !env.PIPELINE_SQL_SOURCE_RO_USER || !env.PIPELINE_SQL_SOURCE_RO_PASSWORD) return null;
  const python = process.platform === "win32" ? join(resolve(root), ".venv", "Scripts", "python.exe") : join(resolve(root), ".venv", "bin", "python");
  const worker = join(process.cwd(), "tools", "pipelines-agent", "mysql_schema.py");
  if (!existsSync(python) || !existsSync(worker)) return null;
  const identity = createHmac("sha256", memoryKey)
    .update(tenantId).update("\0").update(schema).update("\0")
    .update(env.PIPELINE_SQL_SOURCE_RO_HOST).update("\0").update(env.PIPELINE_SQL_SOURCE_RO_PORT ?? "3306").update("\0")
    .update(env.PIPELINE_SQL_SOURCE_RO_USER).update("\0").update(env.PIPELINE_SQL_SOURCE_RO_PASSWORD).update("\0")
    .update(env.PIPELINE_SQL_SOURCE_RO_SSL_CA ?? "").digest("hex");
  return { tenantId, schema, python, worker, identity, env: {
    NODE_ENV: "development", PATH: env.PATH, Path: env.Path, SystemRoot: env.SystemRoot, SYSTEMROOT: env.SYSTEMROOT,
    PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1", PYTHONIOENCODING: "utf-8",
    PIPELINE_RO_MYSQL_HOST: env.PIPELINE_SQL_SOURCE_RO_HOST,
    PIPELINE_RO_MYSQL_PORT: env.PIPELINE_SQL_SOURCE_RO_PORT ?? "3306",
    PIPELINE_RO_MYSQL_USER: env.PIPELINE_SQL_SOURCE_RO_USER,
    PIPELINE_RO_MYSQL_PASSWORD: env.PIPELINE_SQL_SOURCE_RO_PASSWORD,
    PIPELINE_RO_MYSQL_SSL_CA: env.PIPELINE_SQL_SOURCE_RO_SSL_CA,
  } };
}

export function allowedStgTables(inventoryValue: unknown, config: LocalStgSchemaConfig): { inventory: PipelineInventory; names: string[]; identity: string } {
  let inventory: PipelineInventory;
  try {
    if (!inventoryValue || typeof inventoryValue !== "object" || Array.isArray(inventoryValue)) throw new Error("invalid");
    const row = inventoryValue as Record<string, unknown>;
    inventory = normalizeInventory({ schemaVersion: row.schemaVersion, source: row.source, tenantId: row.tenantId,
      capturedAt: row.capturedAt, jobs: row.jobs, mappings: row.mappings });
  } catch { throw new LocalStgSchemaError(422, "Inventário local inválido para esta verificação."); }
  if (inventory.tenantId !== config.tenantId) throw new LocalStgSchemaError(422, "Inventário de outro cliente.");
  if (!inventory.jobs.length || inventory.jobs.length > MAX_TABLES || inventory.jobs.some((job) => !job.stgTable || !id.test(job.stgTable))) {
    throw new LocalStgSchemaError(422, "Inventário sem tabelas STG válidas para todos os jobs.");
  }
  const names = [...new Set(inventory.jobs.map((job) => job.stgTable as string))].sort();
  if (new Set(names.map((name) => name.toLowerCase())).size !== names.length) throw new LocalStgSchemaError(422, "Tabelas STG duplicadas por caixa.");
  const identity = createHmac("sha256", memoryKey).update(config.identity).update("\0").update(inventoryDigest(inventory)).digest("hex");
  return { inventory, names, identity };
}

export function recentLocalStgSchema(tenantId: string, identity: string, now = Date.now()): PipelineSchemaInventory | null {
  const cached = snapshots.get(tenantId);
  if (!cached || cached.identity !== identity || cached.expiresAt <= now) {
    if (cached) snapshots.delete(tenantId);
    return null;
  }
  return cached.snapshot;
}

export function storeLocalStgSchema(tenantId: string, identity: string, snapshot: PipelineSchemaInventory, now = Date.now()): void {
  if (snapshot.tenantId !== tenantId || !tenantIdPattern.test(tenantId)) throw new LocalStgSchemaError(502, "Snapshot STG de outro cliente.");
  snapshots.set(tenantId, { identity, expiresAt: now + TTL_MS, snapshot });
}

export function acquireLocalStgRead(tenantId: string): () => void {
  if (reads.has(tenantId)) throw new LocalStgSchemaError(409, "Já existe uma verificação STG em andamento para este cliente.");
  reads.add(tenantId);
  return () => reads.delete(tenantId);
}

export async function readLocalStgSchema(config: LocalStgSchemaConfig, names: string[]): Promise<PipelineSchemaInventory> {
  if (!names.length || names.length > MAX_TABLES || names.some((name) => !id.test(name))) throw new LocalStgSchemaError(422, "Tabelas STG não permitidas.");
  const args = [config.worker, "--connect", "--tenant", config.tenantId,
    ...names.flatMap((name) => ["--allow", `${config.schema}.${name}`])];
  const stdout = await new Promise<string>((resolveOutput, reject) => {
    const child = spawn(config.python, args, { cwd: process.cwd(), env: config.env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    let output = ""; let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolveOutput(output);
    };
    const timer = setTimeout(() => { child.kill(); finish(new LocalStgSchemaError(503, "Leitura STG excedeu o tempo.")); }, 20_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { output += chunk; if (Buffer.byteLength(output, "utf8") > 128 * 1024) { child.kill(); finish(new LocalStgSchemaError(502, "Metadados STG excederam o limite.")); } });
    child.on("error", () => finish(new LocalStgSchemaError(503, "Leitor STG indisponível.")));
    child.on("close", (code) => { if (code === 0) finish(); else finish(new LocalStgSchemaError(502, "Não foi possível observar todas as tabelas STG permitidas.")); });
  });
  let parsed: unknown;
  try { parsed = JSON.parse(stdout); } catch { throw new LocalStgSchemaError(502, "Resposta STG inválida."); }
  let snapshot: PipelineSchemaInventory;
  try { snapshot = normalizeSchemaInventory(parsed); } catch { throw new LocalStgSchemaError(502, "Metadados STG inválidos."); }
  const expected = new Set(names.map((name) => `${config.schema}\0${name}`));
  const observed = new Set(snapshot.tables.map((table) => `${table.schema}\0${table.name}`));
  if (snapshot.tenantId !== config.tenantId || observed.size !== expected.size || [...observed].some((table) => !expected.has(table))) {
    throw new LocalStgSchemaError(502, "Resposta STG não corresponde às tabelas autorizadas.");
  }
  return snapshot;
}
