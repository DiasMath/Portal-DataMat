import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export type CommandMode = "validate" | "preview" | "export_excel" | "job_stg" | "procedures_only" | "flow_full";
export type CommandExecutionMode = "synthetic" | "preview_real";
export type CommandState = "queued" | "claimed" | "started" | "finished" | "rejected" | "unknown";
export type CommandInput = { tenantId: string; mode: CommandMode; job: string | null; rows: number | null };
export type CommandRecord = CommandInput & {
  executionMode?: CommandExecutionMode;
  id: string; state: CommandState; fingerprint: string; createdAt: string; expiresAt: string;
  createdBy: string; claimedAt: string | null; startedAt: string | null; finishedAt: string | null;
  leaseHash: string | null; outcome: string | null;
};

export class CommandProtocolError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
const tenantPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const keyPattern = /^[A-Za-z0-9_-]{16,80}$/;
const jobPattern = /^[A-Za-z0-9][A-Za-z0-9_. -]{0,119}$/;
const modes = new Set<CommandMode>(["validate", "preview", "export_excel", "job_stg", "procedures_only", "flow_full"]);

export function commandExecutionMode(env = process.env): CommandExecutionMode | null {
  if (env.PIPELINE_COMMANDS_MODE === "synthetic") return "synthetic";
  if (env.PIPELINE_COMMANDS_MODE === "preview_real" && env.PIPELINE_REAL_PREVIEW_ENABLED === "yes") return "preview_real";
  return null;
}
export function commandsEnabled(env = process.env): boolean { return commandExecutionMode(env) !== null; }
export function allowedCommandTenant(tenantId: string, env = process.env): boolean {
  const name = commandExecutionMode(env) === "preview_real" ? "PIPELINE_REAL_PREVIEW_TENANTS" : "PIPELINE_COMMAND_TENANTS";
  return tenantPattern.test(tenantId) && (env[name] ?? "").split(",").map((item) => item.trim()).includes(tenantId);
}
export function commandAgentKey(tenantId: string, env = process.env): string | null {
  try {
    const name = commandExecutionMode(env) === "preview_real" ? "PIPELINE_REAL_PREVIEW_AGENT_KEYS" : "PIPELINE_COMMAND_AGENT_KEYS";
    const keys: unknown = JSON.parse(env[name] ?? "{}");
    if (!keys || typeof keys !== "object" || Array.isArray(keys)) return null;
    const key = (keys as Record<string, unknown>)[tenantId];
    if (typeof key !== "string" || key.length < 32) return null;
    if (Object.entries(keys).some(([otherTenant, otherKey]) => otherTenant !== tenantId && otherKey === key)) return null;
    return key;
  } catch { return null; }
}
export function authorizedCommandAgent(request: Request, tenantId: string, env = process.env): boolean {
  if (!commandsEnabled(env) || !allowedCommandTenant(tenantId, env)) return false;
  const expected = commandAgentKey(tenantId, env);
  const header = request.headers.get("authorization");
  if (!expected || !header?.startsWith("Bearer ")) return false;
  const received = header.slice(7);
  const left = createHash("sha256").update(received).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}
export function normalizeCommandInput(input: unknown, allowedJobs: string[], executionMode: CommandExecutionMode = "synthetic"): CommandInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new CommandProtocolError(400, "Comando inválido.");
  const item = input as Record<string, unknown>;
  if (Object.keys(item).some((key) => !["tenantId", "mode", "job", "rows"].includes(key))) throw new CommandProtocolError(400, "Campo não permitido no comando.");
  if (typeof item.tenantId !== "string" || !tenantPattern.test(item.tenantId)) throw new CommandProtocolError(400, "Tenant inválido.");
  if (typeof item.mode !== "string" || !modes.has(item.mode as CommandMode)) throw new CommandProtocolError(400, "Modo inválido.");
  const mode = item.mode as CommandMode;
  if (executionMode === "preview_real" && mode !== "preview") throw new CommandProtocolError(403, "Somente prévia real de um job está habilitada.");
  const needsJob = ["preview", "export_excel", "job_stg"].includes(mode);
  const acceptsRows = mode === "preview" || mode === "export_excel";
  let job: string | null = null;
  let rows: number | null = null;
  if (needsJob) {
    if (typeof item.job !== "string" || !jobPattern.test(item.job) || !allowedJobs.includes(item.job)) throw new CommandProtocolError(400, "Job fora da allowlist.");
    job = item.job;
  } else if (item.job !== undefined && item.job !== null) throw new CommandProtocolError(400, "Este modo não aceita job.");
  if (acceptsRows) {
    if (typeof item.rows !== "number" || !Number.isSafeInteger(item.rows) || item.rows < 1 || item.rows > 100_000) throw new CommandProtocolError(400, "Limite de linhas inválido.");
    rows = item.rows;
    if (executionMode === "preview_real" && rows > 20) throw new CommandProtocolError(400, "Prévia real limitada a 20 linhas.");
  } else if (item.rows !== undefined && item.rows !== null) throw new CommandProtocolError(400, "Este modo não aceita limite de linhas.");
  return { tenantId: item.tenantId, mode, job, rows };
}
export function allowedCommandJobs(tenantId: string, env = process.env): string[] {
  try {
    const name = commandExecutionMode(env) === "preview_real" ? "PIPELINE_REAL_PREVIEW_ALLOWED_JOBS" : "PIPELINE_COMMAND_ALLOWED_JOBS";
    const value: unknown = JSON.parse(env[name] ?? "{}");
    const jobs = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>)[tenantId] : null;
    return Array.isArray(jobs) ? jobs.filter((job): job is string => typeof job === "string" && jobPattern.test(job)).slice(0, 100) : [];
  } catch { return []; }
}
export function parseIdempotencyKey(value: string | null): string {
  if (!value || !keyPattern.test(value)) throw new CommandProtocolError(400, "Idempotency-Key inválida.");
  return value;
}
export function commandIdentity(actorUid: string, tenantId: string, key: string, input: CommandInput) {
  const id = "cmd-" + createHash("sha256").update(`${actorUid}\0${tenantId}\0${key}`).digest("hex").slice(0, 40);
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  return { id, fingerprint };
}
export function newLease() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: createHash("sha256").update(token).digest("hex") };
}
export function leaseMatches(token: string | null, expectedHash: string | null): boolean {
  if (!token || !expectedHash || !/^[A-Za-z0-9_-]{40,80}$/.test(token)) return false;
  const left = createHash("sha256").update(token).digest();
  const right = Buffer.from(expectedHash, "hex");
  return right.length === left.length && timingSafeEqual(left, right);
}
export function commandExpiresAt(now = Date.now()): string { return new Date(now + 10 * 60_000).toISOString(); }

export function publicCommand(record: CommandRecord) {
  const { id, tenantId, mode, job, rows, state, createdAt, expiresAt, claimedAt, startedAt, finishedAt, outcome } = record;
  return { id, tenantId, mode, job, rows, executionMode: record.executionMode ?? "synthetic", state, createdAt, expiresAt, claimedAt, startedAt, finishedAt, outcome };
}

export function assertCommandRecordTenant(record: CommandRecord, tenantId: string): void {
  if (record.tenantId !== tenantId) throw new CommandProtocolError(503, "Comando armazenado em tenant incorreto.");
}

export async function readCommandJson(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new CommandProtocolError(415, "Content-Type inválido.");
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 2048) throw new CommandProtocolError(413, "Comando muito grande.");
  const reader = request.body?.getReader();
  if (!reader) throw new CommandProtocolError(400, "Corpo vazio.");
  let length = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 2048) { await reader.cancel(); throw new CommandProtocolError(413, "Comando muito grande."); }
    chunks.push(value);
  }
  if (!length) throw new CommandProtocolError(400, "Corpo vazio.");
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new CommandProtocolError(400, "JSON inválido."); }
}

export function parseCommandId(value: string): string {
  if (!/^cmd-[a-f0-9]{40}$/.test(value)) throw new CommandProtocolError(400, "ID de comando inválido.");
  return value;
}

export function assertCommandSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const expected = new URL(request.url).origin;
  const host = request.headers.get("host");
  const localOrigin = process.env.NODE_ENV !== "production" && host !== null &&
    /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host) && origin === `http://${host}`;
  if (site === "cross-site" || (origin ? origin !== expected && !localOrigin : site !== "same-origin")) {
    throw new CommandProtocolError(403, "Origem não permitida.");
  }
}

export function parseCommandTenant(value: string | null): string {
  if (!value || !tenantPattern.test(value)) throw new CommandProtocolError(400, "Tenant inválido.");
  return value;
}

export function normalizeCommandEvent(input: unknown): { state: "started" | "finished" | "rejected" | "unknown"; outcome: string | null } {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new CommandProtocolError(400, "Evento inválido.");
  const item = input as Record<string, unknown>;
  if (Object.keys(item).some((key) => !["state", "outcome"].includes(key))) throw new CommandProtocolError(400, "Campo não permitido no evento.");
  if (item.state === "started" && item.outcome === undefined) return { state: "started", outcome: null };
  if (item.state === "finished" && ["synthetic_exit_0", "synthetic_nonzero", "preview_exit_0", "preview_nonzero"].includes(String(item.outcome))) return { state: "finished", outcome: item.outcome as string };
  if (item.state === "rejected" && ["gate_closed", "invalid_plan"].includes(String(item.outcome))) return { state: "rejected", outcome: item.outcome as string };
  if (item.state === "unknown" && ["interrupted", "timeout_or_launch_uncertain"].includes(String(item.outcome))) return { state: "unknown", outcome: item.outcome as string };
  throw new CommandProtocolError(400, "Transição ou resultado inválido.");
}

export function applyCommandEvent(record: CommandRecord, event: ReturnType<typeof normalizeCommandEvent>, now: string): CommandRecord {
  if (event.state === "finished") {
    const allowed = (record.executionMode ?? "synthetic") === "preview_real" ? ["preview_exit_0", "preview_nonzero"] : ["synthetic_exit_0", "synthetic_nonzero"];
    if (!allowed.includes(event.outcome ?? "")) throw new CommandProtocolError(409, "Resultado incompatível com o modo do agente.");
  }
  if (record.state === event.state && record.outcome === event.outcome) return record;
  if (event.state === "started" && record.state === "claimed" && Date.parse(record.expiresAt) > Date.parse(now)) {
    return { ...record, state: "started", startedAt: now };
  }
  if (event.state === "finished" && record.state === "started") {
    return { ...record, state: "finished", outcome: event.outcome, finishedAt: now };
  }
  if (event.state === "rejected" && record.state === "claimed") {
    return { ...record, state: "rejected", outcome: event.outcome, finishedAt: now };
  }
  if (event.state === "unknown" && (record.state === "claimed" || record.state === "started")) {
    return { ...record, state: "unknown", outcome: event.outcome, finishedAt: now };
  }
  throw new CommandProtocolError(409, "Transição de comando inválida.");
}

export function isExpiredQueued(record: CommandRecord | undefined, now = Date.now()): boolean {
  return record?.state === "queued" && Date.parse(record.expiresAt) <= now;
}
