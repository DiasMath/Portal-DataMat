import { NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { commandAgentTenant } from "@/lib/pipelines/command-agent";
import { assertCommandRecordTenant, type CommandRecord } from "@/lib/pipelines/command-protocol";
import { auditCommand, commandFailure, commandItem, commandQueue, commandResponse } from "@/lib/pipelines/command-store";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const tenantId = commandAgentTenant(request);
    if (!adminDb) return commandResponse({ error: "Armazenamento indisponível." }, 503);
    const queue = commandQueue(tenantId);
    const head = await queue.get();
    const id = head.data()?.activeCommandId;
    if (typeof id !== "string") return commandResponse({ command: null });
    const item = commandItem(tenantId, id);
    const command = (await item.get()).data() as CommandRecord | undefined;
    if (command) assertCommandRecordTenant(command, tenantId);
    if (!command || command.state === "finished" || command.state === "rejected" || command.state === "unknown") return commandResponse({ command: null });
    if (Date.parse(command.expiresAt) <= Date.now()) {
      await adminDb.runTransaction(async (transaction) => {
        const [snap, headNow] = await Promise.all([transaction.get(item), transaction.get(queue)]);
        const current = snap.data() as CommandRecord | undefined;
        if (current) assertCommandRecordTenant(current, tenantId);
        if (!current || current.state === "finished" || current.state === "rejected" || current.state === "unknown" || Date.parse(current.expiresAt) > Date.now()) return;
        const now = new Date().toISOString();
        const updated: CommandRecord = { ...current, state: "unknown", outcome: "expired", finishedAt: now };
        transaction.set(item, updated);
        if (current.state === "queued" && headNow.data()?.activeCommandId === id) transaction.set(queue, { activeCommandId: null, updatedAt: now }, { merge: true });
        auditCommand(transaction, "PIPELINE_COMMAND_EXPIRED", updated, "agent:" + tenantId, now);
      });
      return commandResponse({ command: null });
    }
    if (command.state !== "queued") return commandResponse({ command: null });
    const { mode, job, rows, expiresAt } = command;
    if ((command.executionMode ?? "synthetic") !== process.env.PIPELINE_COMMANDS_MODE) return commandResponse({ error: "Modo do agente divergente." }, 409);
    return commandResponse({ command: { id, tenantId, mode, job, rows, expiresAt, executionMode: command.executionMode ?? "synthetic" } });
  } catch (error) { return commandFailure(error); }
}
