import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { normalizePipelineSnapshot } from "@/lib/pipelines/normalize-snapshot";

export const runtime = "nodejs";
const MAX_BYTES = 512 * 1024;

function authorized(request: NextRequest, expected: string): boolean {
  const header = request.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return false;
  const received = header.slice(7);
  const left = createHash("sha256").update(received).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

async function limitedBody(request: NextRequest): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("empty");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error("too_large");
    }
    chunks.push(value);
  }
  if (size === 0) throw new Error("empty");
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
}

export async function POST(request: NextRequest) {
  const key = process.env.PIPELINE_AGENT_KEY;
  const allowed = (process.env.PIPELINE_AGENT_TENANTS ?? "")
    .split(",").map((tenant) => tenant.trim()).filter(Boolean);
  if (!key || key.length < 32 || allowed.length === 0) {
    return NextResponse.json({ error: "Ponte não configurada" }, { status: 503 });
  }
  if (!authorized(request, key)) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "Content-Type inválido" }, { status: 415 });
  }
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_BYTES) {
    return NextResponse.json({ error: "Snapshot muito grande" }, { status: 413 });
  }
  let input: unknown;
  try {
    input = JSON.parse(await limitedBody(request));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error && error.message === "too_large" ? "Snapshot muito grande" : "JSON inválido" },
      { status: error instanceof Error && error.message === "too_large" ? 413 : 400 },
    );
  }
  let snapshot;
  try {
    snapshot = normalizePipelineSnapshot(input);
  } catch {
    return NextResponse.json({ error: "Snapshot inválido" }, { status: 400 });
  }
  if (!allowed.includes(snapshot.tenantId)) {
    return NextResponse.json({ error: "Tenant não permitido" }, { status: 403 });
  }
  if (!adminDb) {
    return NextResponse.json({ error: "Armazenamento indisponível" }, { status: 503 });
  }
  // O documento guarda apenas o run mais recente, evitando histórico sem limite.
  const latestRun = snapshot.runs.at(-1) ?? null;
  const receivedAt = new Date().toISOString();
  try {
    const ref = adminDb.collection("pipelineAgentSnapshots").doc(snapshot.tenantId);
    await adminDb.runTransaction(async (transaction) => {
      const previous = await transaction.get(ref);
      const previousRun = previous.data()?.lastRun as { startedAt?: unknown } | null | undefined;
      const previousLines = previous.data()?.linesRead;
      const previousStart = typeof previousRun?.startedAt === "string" ? Date.parse(previousRun.startedAt) : NaN;
      const nextStart = latestRun ? Date.parse(latestRun.startedAt) : NaN;
      const keepPrevious = Number.isFinite(previousStart)
        && (!Number.isFinite(nextStart) || nextStart < previousStart
          || (nextStart === previousStart && typeof previousLines === "number"
            && snapshot.linesRead < previousLines));
      transaction.set(ref, {
        schemaVersion: 1,
        tenantId: snapshot.tenantId,
        source: snapshot.source,
        linesRead: keepPrevious && typeof previousLines === "number" ? previousLines : snapshot.linesRead,
        receivedAt,
        lastRun: keepPrevious ? previousRun : latestRun,
      });
    });
  } catch {
    return NextResponse.json({ error: "Não foi possível guardar o snapshot" }, { status: 503 });
  }
  return NextResponse.json(
    { accepted: true, tenantId: snapshot.tenantId, receivedAt },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
