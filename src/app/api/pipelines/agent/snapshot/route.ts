import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { normalizePipelineSnapshot } from "@/lib/pipelines/normalize-snapshot";
import { ambiguousRunCount, historicalRuns, historyDigest, MAX_HISTORY_PER_TENANT, shouldKeepLastRun, shouldReplaceHistoricalRun } from "@/lib/pipelines/run-history";
import type { PipelineRun } from "@/lib/pipelines/types";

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
  // Última run e histórico saneado são guardados juntos, sem log bruto.
  const histories = historicalRuns(snapshot.tenantId, snapshot.runs);
  const latestObservedStart = Math.max(...snapshot.runs.map((run) => Date.parse(run.startedAt)));
  const latestCandidate = histories.at(-1)?.run ?? null;
  const latestRun = latestCandidate && Date.parse(latestCandidate.startedAt) === latestObservedStart ? latestCandidate : null;
  const digest = historyDigest(histories);
  const receivedAt = new Date().toISOString();
  try {
    const ref = adminDb.collection("pipelineAgentSnapshots").doc(snapshot.tenantId);
    const history = ref.collection("runs");
    const historyRefs = histories.map((item) => history.doc(item.id));
    const historyState = await adminDb.runTransaction(async (transaction) => {
      const previous = await transaction.get(ref);
      const previousRun = previous.data()?.lastRun as PipelineRun | null | undefined;
      const previousLines = previous.data()?.linesRead;
      const keepPrevious = shouldKeepLastRun(previousRun, previousLines, latestRun, snapshot.linesRead);
      const updateHistory = !keepPrevious && previous.data()?.historyDigest !== digest;
      const needsPrune = updateHistory || previous.data()?.historyPrunePending === true;
      const effectiveDigest = updateHistory ? digest : previous.data()?.historyDigest ?? null;
      const existingHistory = updateHistory
        ? await Promise.all(historyRefs.map((item) => transaction.get(item)))
        : [];
      transaction.set(ref, {
        schemaVersion: 1,
        tenantId: snapshot.tenantId,
        source: snapshot.source,
        linesRead: keepPrevious && typeof previousLines === "number" ? previousLines : snapshot.linesRead,
        receivedAt,
        lastRun: keepPrevious ? previousRun : latestRun,
        historyDigest: effectiveDigest,
        historyPrunePending: needsPrune,
        ambiguousRunCount: ambiguousRunCount(snapshot.runs),
      });
      if (updateHistory) {
        histories.forEach((item, index) => {
          const existing = existingHistory[index].data()?.run as PipelineRun | undefined;
          if (!shouldReplaceHistoricalRun(existing ?? null, item.run) || (existing && JSON.stringify(existing) === JSON.stringify(item.run))) return;
          transaction.set(historyRefs[index], {
            schemaVersion: 1,
            tenantId: snapshot.tenantId,
            startedAtMillis: item.startedAtMillis,
            receivedAt,
            run: item.run,
          });
        });
      }
      return { needsPrune, effectiveDigest };
    });
    if (historyState.needsPrune) {
      const overflow = await history.orderBy("startedAtMillis", "desc").offset(MAX_HISTORY_PER_TENANT).limit(100).get();
      if (!overflow.empty) {
        const batch = adminDb.batch();
        overflow.docs.forEach((doc) => batch.delete(doc.ref));
        await batch.commit();
      }
      await adminDb.runTransaction(async (transaction) => {
        const current = await transaction.get(ref);
        if (current.data()?.historyDigest === historyState.effectiveDigest) transaction.update(ref, { historyPrunePending: false });
      });
    }
  } catch {
    return NextResponse.json({ error: "Não foi possível guardar o snapshot" }, { status: 503 });
  }
  return NextResponse.json(
    { accepted: true, tenantId: snapshot.tenantId, receivedAt },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
