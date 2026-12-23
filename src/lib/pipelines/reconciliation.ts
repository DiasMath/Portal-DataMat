import { createHash, timingSafeEqual } from "node:crypto";
import type { PipelineRun, PipelineRunVerification } from "./types";
import { snapshotAgentKeys } from "./snapshot-agent";

export class ReconciliationError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const tenantPattern = /^[A-Za-z0-9_-]{1,64}$/;
const localTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/;
type Data = Record<string, unknown>;

function object(value: unknown, keys: string[]): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ReconciliationError(400, "Reconciliação inválida.");
  const item = value as Data;
  if (Object.keys(item).some((key) => !keys.includes(key))) throw new ReconciliationError(400, "Campo não permitido na reconciliação.");
  return item;
}
function localMillis(value: unknown): number {
  if (typeof value !== "string" || !localTime.test(value)) throw new ReconciliationError(400, "Horário local inválido.");
  const millis = Date.parse(`${value}Z`);
  if (!Number.isFinite(millis) || new Date(millis).toISOString().slice(0, 19) !== value.slice(0, 19)) throw new ReconciliationError(400, "Horário local inválido.");
  return millis;
}
function tenantMap(name: string, tenantId: string, env = process.env): unknown {
  try {
    const map: unknown = JSON.parse(env[name] ?? "{}");
    return map && typeof map === "object" && !Array.isArray(map) ? (map as Data)[tenantId] : null;
  } catch { return null; }
}
export function allowedReconciliationTenant(tenantId: string, env = process.env): boolean {
  return tenantPattern.test(tenantId) && (env.PIPELINE_RECONCILE_TENANTS ?? "").split(",").map((part) => part.trim()).includes(tenantId);
}
export function reconciliationAgentKey(tenantId: string, env = process.env): string | null {
  try {
    const keys: unknown = JSON.parse(env.PIPELINE_RECONCILE_AGENT_KEYS ?? "{}");
    if (!keys || typeof keys !== "object" || Array.isArray(keys)) return null;
    const key = (keys as Data)[tenantId];
    if (typeof key !== "string" || key.length < 32) return null;
    if (key === env.PIPELINE_AGENT_KEY) return null;
    if ([...snapshotAgentKeys(env).values()].includes(key)) return null;
    if (Object.entries(keys).some(([other, value]) => other !== tenantId && value === key)) return null;
    return key;
  } catch { return null; }
}
export function authorizedReconciliationAgent(request: Request, tenantId: string, env = process.env): boolean {
  if (!allowedReconciliationTenant(tenantId, env)) return false;
  const expected = reconciliationAgentKey(tenantId, env);
  const header = request.headers.get("authorization");
  if (!expected || !header?.startsWith("Bearer ")) return false;
  return timingSafeEqual(createHash("sha256").update(header.slice(7)).digest(), createHash("sha256").update(expected).digest());
}
export function reconciliationTimeZone(tenantId: string, env = process.env): string | null {
  const zone = tenantMap("PIPELINE_RECONCILE_TIMEZONES", tenantId, env);
  if (typeof zone !== "string" || zone.length > 64 || !/^[A-Za-z_+-]+(?:\/[A-Za-z_+-]+)*$/.test(zone)) return null;
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return zone; } catch { return null; }
}

export type MatchedReconciliation = {
  tenantId: string;
  runStartedAt: string;
  verification: Omit<PipelineRunVerification, "verifiedAt">;
};

export function normalizeReconciliation(value: unknown, expectedZone: string): MatchedReconciliation {
  const item = object(value, ["schemaVersion", "source", "tenantId", "runStartedAt", "match", "reason", "executionId", "dbStartedAt", "dbFinishedAt", "etl", "gateway", "inconsistent", "timeZone", "windowSeconds"]);
  if (item.schemaVersion !== 1 || item.source !== "execution_logger_readonly" || item.match !== "matched" || item.reason !== null) throw new ReconciliationError(400, "Somente fonte real com pareamento único é aceita.");
  if (typeof item.tenantId !== "string" || !tenantPattern.test(item.tenantId)) throw new ReconciliationError(400, "Tenant inválido.");
  if (item.timeZone !== expectedZone || item.windowSeconds !== 180) throw new ReconciliationError(400, "Fuso ou janela de pareamento inválidos.");
  if (typeof item.executionId !== "number" || !Number.isSafeInteger(item.executionId) || item.executionId <= 0) throw new ReconciliationError(400, "ID de execução inválido.");
  const runMillis = localMillis(item.runStartedAt);
  const dbMillis = localMillis(item.dbStartedAt);
  if (Math.abs(dbMillis - runMillis) > 180_000) throw new ReconciliationError(400, "Execução fora da janela de pareamento.");
  const finishedMillis = item.dbFinishedAt === null ? null : localMillis(item.dbFinishedAt);
  if (finishedMillis !== null && finishedMillis < dbMillis) throw new ReconciliationError(400, "Término anterior ao início.");
  const etl = object(item.etl, ["status", "evidence"]);
  const gateway = object(item.gateway, ["status", "evidence"]);
  const etlStatus = etl.status;
  const gatewayStatus = gateway.status;
  if (!["success", "failed", "partial", "unknown"].includes(String(etlStatus)) || !["success", "failed", "not_configured", "unknown"].includes(String(gatewayStatus))) throw new ReconciliationError(400, "Status inválido.");
  if (etlStatus === "unknown" ? !["execution_not_terminal", "terminal_status_without_valid_end"].includes(String(etl.evidence)) : etl.evidence !== "execution_logger") throw new ReconciliationError(400, "Evidência ETL inválida.");
  if (gatewayStatus === "unknown" ? gateway.evidence !== "gateway_not_confirmed" : gateway.evidence !== "execution_logger") throw new ReconciliationError(400, "Evidência do gateway inválida.");
  if (finishedMillis === null && (etlStatus !== "unknown" || gatewayStatus !== "unknown")) throw new ReconciliationError(400, "Status terminal sem término confirmado.");
  const inconsistent = etlStatus === "failed" && gatewayStatus === "success";
  if (item.inconsistent !== inconsistent) throw new ReconciliationError(400, "Inconsistência inválida.");
  return {
    tenantId: item.tenantId, runStartedAt: item.runStartedAt as string,
    verification: {
      source: "execution_logger_readonly", executionId: item.executionId,
      timeZone: expectedZone, windowSeconds: 180, dbStartedAt: item.dbStartedAt as string,
      dbFinishedAt: item.dbFinishedAt as string | null,
      etl: etl as PipelineRunVerification["etl"], gateway: gateway as PipelineRunVerification["gateway"], inconsistent,
    },
  };
}

export function withVerification(run: PipelineRun, verification: PipelineRunVerification): PipelineRun {
  if (run.status === "failed" && verification.etl.status === "success") throw new ReconciliationError(409, "Falha observada diverge do sucesso no ExecutionLogger.");
  const prior = run.verification;
  if (prior) {
    if (prior.executionId !== verification.executionId || prior.timeZone !== verification.timeZone) throw new ReconciliationError(409, "Execução já vinculada a outra evidência.");
    for (const side of ["etl", "gateway"] as const) {
      if (prior[side].status !== "unknown" && verification[side].status === "unknown") throw new ReconciliationError(409, "Evidência confirmada não pode regredir.");
      if (prior[side].status !== "unknown" && verification[side].status !== prior[side].status) throw new ReconciliationError(409, "Status confirmado conflitante.");
    }
  }
  const status = verification.etl.status === "success" ? "success" : verification.etl.status === "failed" ? "failed" : run.status;
  return { ...run, status, verification };
}

export async function readReconciliationJson(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new ReconciliationError(415, "Content-Type inválido.");
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 4096) throw new ReconciliationError(413, "Reconciliação muito grande.");
  const reader = request.body?.getReader();
  if (!reader) throw new ReconciliationError(400, "Corpo vazio.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 4096) { await reader.cancel(); throw new ReconciliationError(413, "Reconciliação muito grande."); }
    chunks.push(value);
  }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new ReconciliationError(400, "JSON inválido."); }
}
