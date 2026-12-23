import { adminDb } from "@/lib/firebase-admin";
import { CommandProtocolError, type CommandRecord } from "@/lib/pipelines/command-protocol";

export function commandQueue(tenantId: string) {
  if (!adminDb) throw new CommandProtocolError(503, "Armazenamento indisponível.");
  return adminDb.collection("pipelineCommandQueues").doc(tenantId);
}

export function commandItem(tenantId: string, id: string) {
  return commandQueue(tenantId).collection("items").doc(id);
}

export function auditCommand(transaction: FirebaseFirestore.Transaction, action: string, record: CommandRecord, actor: string, at: string) {
  if (!adminDb) throw new CommandProtocolError(503, "Armazenamento indisponível.");
  transaction.set(adminDb.collection("auditLogs").doc(), {
    action, actorUid: actor, targetType: "pipeline_command", targetId: record.id,
    details: { tenantId: record.tenantId, mode: record.mode, state: record.state, outcome: record.outcome }, createdAt: at,
  });
}

export function commandFailure(error: unknown): Response {
  if (error instanceof CommandProtocolError) return Response.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "private, no-store" } });
  return Response.json({ error: "Comandos indisponíveis." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
}

export function commandResponse(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function requireSynthetic(): void {
  if (process.env.PIPELINE_COMMANDS_MODE !== "synthetic") throw new CommandProtocolError(503, "Comandos manuais desativados.");
}
