import { NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { commandAgentTenant } from "@/lib/pipelines/command-agent";
import { assertCommandRecordTenant, commandExecutionMode, CommandProtocolError, newLease, parseCommandId, type CommandRecord } from "@/lib/pipelines/command-protocol";
import { auditCommand, commandFailure, commandItem, commandQueue, commandResponse } from "@/lib/pipelines/command-store";

export const runtime = "nodejs";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const tenantId = commandAgentTenant(request);
    const id = parseCommandId((await context.params).id);
    if (!adminDb) throw new CommandProtocolError(503, "Armazenamento indisponível.");
    const queue = commandQueue(tenantId);
    const item = commandItem(tenantId, id);
    const lease = newLease();
    await adminDb.runTransaction(async (transaction) => {
      const [head, snap] = await Promise.all([transaction.get(queue), transaction.get(item)]);
      const current = snap.data() as CommandRecord | undefined;
      if (current) assertCommandRecordTenant(current, tenantId);
      if (head.data()?.activeCommandId !== id || !current || current.state !== "queued") throw new CommandProtocolError(409, "Comando não disponível para claim.");
      if ((current.executionMode ?? "synthetic") !== commandExecutionMode()) throw new CommandProtocolError(409, "Modo do agente divergente.");
      if (Date.parse(current.expiresAt) <= Date.now()) throw new CommandProtocolError(410, "Comando expirado.");
      const now = new Date().toISOString();
      const updated: CommandRecord = { ...current, state: "claimed", claimedAt: now, leaseHash: lease.hash };
      transaction.set(item, updated);
      auditCommand(transaction, "PIPELINE_COMMAND_CLAIMED", updated, "agent:" + tenantId, now);
    });
    return commandResponse({ state: "claimed", leaseToken: lease.token });
  } catch (error) { return commandFailure(error); }
}
