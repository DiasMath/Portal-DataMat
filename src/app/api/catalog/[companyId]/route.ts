import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { validateAuthorized } from "@/lib/auth-helpers";
import { catalogScope, type CatalogKind, type CatalogUser } from "@/lib/catalog-access";
import { resolvePowerBiRlsAccess } from "@/lib/powerbi-dynamic-rls";

export async function GET(request: NextRequest, context: { params: Promise<{ companyId: string }> }) {
  const user = await validateAuthorized(request);
  if (!user) return NextResponse.json({ error: "Acesso negado" }, { status: 403 });
  const kind = request.nextUrl.searchParams.get("kind") as CatalogKind;
  if (kind !== "dashboard" && kind !== "resource") return NextResponse.json({ error: "Tipo inválido" }, { status: 400 });
  if (!adminDb) return NextResponse.json({ error: "Serviço indisponível" }, { status: 503 });
  const { companyId } = await context.params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(companyId)) return NextResponse.json({ error: "Empresa inválida" }, { status: 400 });
  const profile = user.userData as CatalogUser;
  const scope = catalogScope(profile, kind, companyId);
  if (!scope) return NextResponse.json({ error: "Acesso negado" }, { status: 403 });
  try {
    const collection = kind === "dashboard" ? "dashboards" : "resources";
    const [company, docs] = await Promise.all([
      adminDb.collection("companies").doc(companyId).get(),
      scope === "all"
        ? adminDb.collection(collection).where("companyId", "==", companyId).get().then((snapshot) => snapshot.docs)
        : Promise.all(scope.map((id) => adminDb!.collection(collection).doc(id).get())).then((snapshots) => snapshots.filter((doc) => doc.exists)),
    ]);
    if (!company.exists || (company.data()?.active === false && profile.role !== "master_admin" && profile.role !== "admin")) {
      return NextResponse.json({ error: "Empresa não encontrada" }, { status: 404 });
    }
    const items = docs.filter((doc) => doc.data()?.companyId === companyId && (kind === "dashboard" || doc.data()?.active === true))
      .filter((doc) => kind !== "dashboard" || resolvePowerBiRlsAccess(
        doc.data()?.rlsMode, doc.data()?.rlsRoles, profile.permissions?.powerBiRlsRoles,
        profile.permissions?.powerBiDynamicFilters, doc.id,
      ) !== undefined)
      .map((doc) => kind === "dashboard"
        ? { id: doc.id, name: doc.data()?.name ?? doc.id, description: doc.data()?.description ?? null }
        : { id: doc.id, name: doc.data()?.name ?? doc.id, description: doc.data()?.description ?? null,
            url: doc.data()?.url ?? "", type: doc.data()?.type ?? "form", active: true });
    return NextResponse.json({ company: { id: company.id, name: company.data()?.name ?? company.id }, items },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[catalog] Falha ao carregar itens:", error);
    return NextResponse.json({ error: "Não foi possível carregar os dados" }, { status: 500 });
  }
}
