import { NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { commandAgentTenant } from "@/lib/pipelines/command-agent";
import { applyCommandEvent, assertCommandRecordTenant, commandExecutionMode, CommandProtocolError, leaseMatches, normalizeCommandEvent, parseCommandId, readCommandJson, type CommandRecord } from "@/lib/pipelines/command-protocol";
import { auditCommand, commandFailure, commandItem, commandQueue, commandResponse } from "@/lib/pipelines/command-store";

export const runtime = "nodejs";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const tenantId = commandAgentTenant(request);
    const id = parseCommandId((await context.params).id);
    const lease = request.headers.get("x-command-lease");
    const event = normalizeCommandEvent(await readCommandJson(request));
    if (!adminDb) throw new CommandProtocolError(503, "Armazenamento indisponível.");
    const queue = commandQueue(tenantId);
    const item = commandItem(tenantId, id);
    const result = await adminDb.runTransaction(async (transaction) => {
      const [head, snap] = await Promise.all([transaction.get(queue), transaction.get(item)]);
      const current = snap.data() as CommandRecord | undefined;
      if (current) assertCommandRecordTenant(current, tenantId);
      if (!current || !leaseMatches(lease, current.leaseHash)) throw new CommandProtocolError(403, "Lease inválido.");
      if ((current.executionMode ?? "synthetic") !== commandExecutionMode()) throw new CommandProtocolError(409, "Modo do agente divergente.");
      if (head.data()?.activeCommandId !== id && current.state !== "finished" && current.state !== "rejected") throw new CommandProtocolError(409, "Comando não está ativo.");
      const now = new Date().toISOString();
      const updated = applyCommandEvent(current, event, now);
      if (updated !== current) {
        transaction.set(item, updated);
        if (updated.state === "finished" || updated.state === "rejected") transaction.set(queue, { activeCommandId: null, updatedAt: now }, { merge: true });
        auditCommand(transaction, `PIPELINE_COMMAND_${updated.state.toUpperCase()}`, updated, "agent:" + tenantId, now);
      }
      return updated;
    });
    return commandResponse({ state: result.state });
  } catch (error) { return commandFailure(error); }
}
