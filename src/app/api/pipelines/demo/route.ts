import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { demoFlow } from "@/lib/pipelines/demo-data";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const actor = await validateMasterAdmin(request);
  if (!actor) {
    return NextResponse.json({ error: "Acesso negado" }, { status: 403 });
  }
  return NextResponse.json(demoFlow, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
