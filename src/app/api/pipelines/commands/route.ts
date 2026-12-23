import { NextRequest } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { allowedCommandJobs, allowedCommandTenant, assertCommandRecordTenant, assertCommandSameOrigin, commandAgentKey, commandExecutionMode, commandExpiresAt, commandIdentity, CommandProtocolError, isExpiredQueued, normalizeCommandInput, parseCommandTenant, parseIdempotencyKey, publicCommand, readCommandJson, type CommandRecord } from "@/lib/pipelines/command-protocol";
import { auditCommand, commandFailure, commandItem, commandQueue, commandResponse, requireSynthetic } from "@/lib/pipelines/command-store";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const actor = await validateMasterAdmin(request);
  if (!actor) return commandResponse({ error: "Acesso negado." }, 403);
  try {
    requireSynthetic();
    const tenantId = parseCommandTenant(request.nextUrl.searchParams.get("tenantId"));
    if (!allowedCommandTenant(tenantId)) throw new CommandProtocolError(403, "Tenant não permitido.");
    const queue = commandQueue(tenantId);
    if (!adminDb) throw new CommandProtocolError(503, "Armazenamento indisponível.");
    const activeCommandId = await adminDb.runTransaction(async (transaction) => {
      const head = await transaction.get(queue);
      const id = head.data()?.activeCommandId;
      if (typeof id !== "string") return null;
      const active = await transaction.get(commandItem(tenantId, id));
      const record = active.data() as CommandRecord | undefined;
      if (record) assertCommandRecordTenant(record, tenantId);
      if (!record || !isExpiredQueued(record)) return id;
      const now = new Date().toISOString();
      const expired: CommandRecord = { ...record, state: "unknown", outcome: "expired", finishedAt: now };
      transaction.set(active.ref, expired);
      transaction.set(queue, { activeCommandId: null, updatedAt: now }, { merge: true });
      auditCommand(transaction, "PIPELINE_COMMAND_EXPIRED", expired, "system", now);
      return null;
    });
    const items = await queue.collection("items").orderBy("createdAt", "desc").limit(20).get();
    return commandResponse({ mode: commandExecutionMode(), allowedJobs: allowedCommandJobs(tenantId), activeCommandId, commands: items.docs.map((doc) => {
      const record = doc.data() as CommandRecord;
      assertCommandRecordTenant(record, tenantId);
      return publicCommand(record);
    }) });
  } catch (error) { return commandFailure(error); }
}

export async function POST(request: NextRequest) {
  const actor = await validateMasterAdmin(request);
  if (!actor) return commandResponse({ error: "Acesso negado." }, 403);
  try {
    requireSynthetic();
    assertCommandSameOrigin(request);
    const key = parseIdempotencyKey(request.headers.get("idempotency-key"));
    const raw = await readCommandJson(request);
    const tenantId = parseCommandTenant((raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>).tenantId : null) as string | null);
    if (!allowedCommandTenant(tenantId) || !commandAgentKey(tenantId)) throw new CommandProtocolError(403, "Tenant não habilitado para comandos.");
    const executionMode = commandExecutionMode();
    if (!executionMode) throw new CommandProtocolError(503, "Comandos manuais desativados.");
    const input = normalizeCommandInput(raw, allowedCommandJobs(tenantId), executionMode);
    const { id, fingerprint } = commandIdentity(actor.uid, tenantId, key, input);
    if (!adminDb) throw new CommandProtocolError(503, "Armazenamento indisponível.");
    const queue = commandQueue(tenantId);
    const item = commandItem(tenantId, id);
    const result = await adminDb.runTransaction(async (transaction) => {
      const [existing, head] = await Promise.all([transaction.get(item), transaction.get(queue)]);
      const activeId = head.data()?.activeCommandId;
      const active = typeof activeId === "string" && activeId !== id ? await transaction.get(commandItem(tenantId, activeId)) : null;
      if (existing.exists) {
        const record = existing.data() as CommandRecord;
        assertCommandRecordTenant(record, tenantId);
        if (record.fingerprint !== fingerprint || (record.executionMode ?? "synthetic") !== executionMode) throw new CommandProtocolError(409, "Chave de idempotência já usada com outro comando.");
        return { record, created: false };
      }
      const activeRecord = active?.data() as CommandRecord | undefined;
      if (activeRecord) assertCommandRecordTenant(activeRecord, tenantId);
      const expiredQueued = isExpiredQueued(activeRecord);
      if (activeId && !expiredQueued) throw new CommandProtocolError(409, "Já existe um comando pendente para este tenant.");
      const now = new Date().toISOString();
      if (expiredQueued && active && activeRecord) {
        const expired: CommandRecord = { ...activeRecord, state: "unknown", outcome: "expired", finishedAt: now };
        transaction.set(active.ref, expired);
        auditCommand(transaction, "PIPELINE_COMMAND_EXPIRED", expired, "system", now);
      }
      const record: CommandRecord = { ...input, executionMode, id, state: "queued", fingerprint, createdAt: now, expiresAt: commandExpiresAt(), createdBy: actor.uid, claimedAt: null, startedAt: null, finishedAt: null, leaseHash: null, outcome: null };
      transaction.set(item, record);
      transaction.set(queue, { activeCommandId: id, updatedAt: now }, { merge: true });
      auditCommand(transaction, "PIPELINE_COMMAND_QUEUED", record, actor.uid, now);
      return { record, created: true };
    });
    return commandResponse({ command: publicCommand(result.record) }, result.created ? 201 : 200);
  } catch (error) { return commandFailure(error); }
}
