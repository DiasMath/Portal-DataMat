import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { historyPageSize, parseHistoryCursor, parseHistoryTenant, summarizeHistoricalRun } from "@/lib/pipelines/run-history";
import type { PipelineRun } from "@/lib/pipelines/types";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  let tenantId: string;
  let limit: number;
  let cursor: string | null;
  try {
    tenantId = parseHistoryTenant(request.nextUrl.searchParams.get("tenantId"));
    limit = historyPageSize(request.nextUrl.searchParams.get("limit"));
    cursor = parseHistoryCursor(request.nextUrl.searchParams.get("cursor"));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Parâmetro inválido.";
    return NextResponse.json({ error: message }, { status: message === "Tenant não permitido." ? 403 : 400, headers: noStore });
  }
  if (!adminDb) return NextResponse.json({ error: "Armazenamento indisponível" }, { status: 503, headers: noStore });
  try {
    const history = adminDb.collection("pipelineAgentSnapshots").doc(tenantId).collection("runs");
    let query = history.orderBy("startedAtMillis", "desc").limit(limit + 1);
    if (cursor) {
      const anchor = await history.doc(cursor).get();
      if (!anchor.exists) return NextResponse.json({ error: "Cursor não encontrado." }, { status: 400, headers: noStore });
      query = query.startAfter(anchor);
    }
    const result = await query.get();
    const page = result.docs.slice(0, limit);
    const runs = page.map((doc) => summarizeHistoricalRun(doc.data().run as PipelineRun));
    const nextCursor = result.docs.length > limit ? page.at(-1)?.id ?? null : null;
    return NextResponse.json({ tenantId, runs, nextCursor }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: "Não foi possível carregar o histórico." }, { status: 503, headers: noStore });
  }
}
