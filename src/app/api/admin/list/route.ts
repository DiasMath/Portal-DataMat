import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { Timestamp } from "firebase-admin/firestore";
import { validateAuthorized } from "@/lib/auth-helpers";
import { canSeeCatalogItem, catalogScope, type CatalogKind, type CatalogUser } from "@/lib/catalog-access";

type Collection = "users" | "companies" | "dashboards" | "resources";
const collections = new Set<Collection>(["users", "companies", "dashboards", "resources"]);

function serialize(record: FirebaseFirestore.DocumentSnapshot) {
  const data = record.data() ?? {};
  return { id: record.id, ...Object.fromEntries(Object.entries(data).map(([key, value]) => [
    key,
    value instanceof Timestamp
      ? { seconds: value.seconds, nanoseconds: value.nanoseconds }
      : value,
  ])) };
}

export async function GET(request: NextRequest) {
  const actor = await validateAuthorized(request);
  if (!actor || !["admin", "master_admin"].includes(actor.role ?? "")) {
    return NextResponse.json({ error: "Acesso negado" }, { status: 403 });
  }
  if (!adminDb) return NextResponse.json({ error: "Serviço indisponível" }, { status: 503 });
  const collection = request.nextUrl.searchParams.get("collection") as Collection;
  const kind = request.nextUrl.searchParams.get("kind");
  if (!collections.has(collection)) {
    return NextResponse.json({ error: "Coleção inválida" }, { status: 400 });
  }
  if (kind !== null && (collection !== "companies" || !["dashboard", "resource"].includes(kind))) {
    return NextResponse.json({ error: "Tipo inválido" }, { status: 400 });
  }

  const profile = actor.userData as CatalogUser;
  const global = profile.role === "master_admin" || profile.permissions?.adminCompanyAccess !== "assigned";
  if (collection === "users" && !global) {
    return NextResponse.json({ error: "Sem permissão para consultar usuários" }, { status: 403 });
  }
  try {
    let documents: FirebaseFirestore.QueryDocumentSnapshot[];
    if (global) {
      documents = (await adminDb.collection(collection).get()).docs;
    } else {
      const candidateIds = new Set([
        profile.companyId,
        ...Object.keys(profile.permissions?.allowedDashboards ?? {}),
        ...Object.keys(profile.permissions?.allowedResources ?? {}),
      ].filter((id): id is string => !!id));
      const companyIds = [...candidateIds].filter((id) => kind
        ? catalogScope(profile, kind as CatalogKind, id) !== null
        : catalogScope(profile, "dashboard", id) !== null || catalogScope(profile, "resource", id) !== null);
      if (collection === "companies") {
        const snapshots = await Promise.all(companyIds.map((id) => adminDb!.collection("companies").doc(id).get()));
        documents = snapshots.filter((doc) => doc.exists) as FirebaseFirestore.QueryDocumentSnapshot[];
      } else {
        const groups: FirebaseFirestore.QueryDocumentSnapshot[][] = [];
        for (let start = 0; start < companyIds.length; start += 10) {
          const chunk = companyIds.slice(start, start + 10);
          groups.push(...(await Promise.all(chunk.map(async (id) =>
            (await adminDb!.collection(collection).where("companyId", "==", id).get()).docs))));
        }
        documents = groups.flat();
      }
      if (collection === "dashboards" || collection === "resources") {
        const kind: CatalogKind = collection === "dashboards" ? "dashboard" : "resource";
        documents = documents.filter((doc) => canSeeCatalogItem(profile, kind, doc.data().companyId, doc.id));
      }
    }
    const records = documents.map(serialize);
    return NextResponse.json({ records }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[admin-list] Falha na consulta:", error);
    return NextResponse.json({ error: "Não foi possível carregar os registros" }, { status: 500 });
  }
}
