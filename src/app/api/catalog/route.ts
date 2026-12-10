import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { validateAuthorized } from "@/lib/auth-helpers";
import { catalogScope, type CatalogKind, type CatalogUser } from "@/lib/catalog-access";

function kindFromRequest(request: NextRequest): CatalogKind | null {
  const kind = request.nextUrl.searchParams.get("kind");
  return kind === "dashboard" || kind === "resource" ? kind : null;
}

export async function GET(request: NextRequest) {
  const user = await validateAuthorized(request);
  const kind = kindFromRequest(request);
  if (!user) return NextResponse.json({ error: "Acesso negado" }, { status: 403 });
  if (!kind) return NextResponse.json({ error: "Tipo inválido" }, { status: 400 });
  if (!adminDb) return NextResponse.json({ error: "Serviço indisponível" }, { status: 503 });

  const profile = user.userData as CatalogUser;
  const grants = kind === "dashboard" ? profile.permissions?.allowedDashboards : profile.permissions?.allowedResources;
  const globalFlag = kind === "dashboard" ? profile.permissions?.canViewDashboardList : profile.permissions?.canViewResourceList;
  const allCompanies = profile.role === "master_admin" ||
    (profile.role === "admin" && profile.permissions?.adminCompanyAccess !== "assigned") ||
    (profile.role !== "admin" && globalFlag === true && Object.keys(grants ?? {}).length === 0);
  try {
    const snapshots = allCompanies
      ? (await adminDb.collection("companies").orderBy("name").get()).docs
      : (await Promise.all([...new Set([profile.companyId, ...Object.keys(grants ?? {})].filter((id): id is string => !!id))]
        .map((id) => adminDb!.collection("companies").doc(id).get()))).filter((doc) => doc.exists);
    const companies = snapshots
      .filter((doc) => catalogScope(profile, kind, doc.id) !== null && doc.data()?.active !== false)
      .map((doc) => ({ id: doc.id, name: doc.data()?.name ?? doc.id,
        description: doc.data()?.description ?? null, logoDataUrl: doc.data()?.logoDataUrl ?? null }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name), "pt-BR"));
    return NextResponse.json({ companies }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[catalog] Falha ao listar empresas:", error);
    return NextResponse.json({ error: "Não foi possível carregar empresas" }, { status: 500 });
  }
}
