import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { validateSession } from "@/lib/auth-helpers";
import { canMutateCatalogItem, type CatalogKind, type CatalogUser } from "@/lib/catalog-access";
import { ACCESS_GRACE_MS, accessFields, accessSignature, effectiveAccessProfile } from "@/lib/access-transition";
import { validPowerBiRlsAssignments, validPowerBiRlsRoles } from "@/lib/powerbi-rls";
import { validDynamicRlsAssignments } from "@/lib/powerbi-dynamic-rls";

type Collection = "users" | "companies" | "dashboards" | "resources";
type Operation = "POST" | "PATCH" | "DELETE";
const collections = new Set<Collection>(["users", "companies", "dashboards", "resources"]);
const fields: Record<Collection, string[]> = {
  users: ["displayName", "companyId", "role", "authorized", "defaultDashboardId", "permissions"],
  companies: ["name", "pbiGroupId", "description", "logoDataUrl", "active"],
  dashboards: ["name", "companyId", "pbiReportId", "description", "active", "isDefault", "displayMode", "frameColor", "frameWidth", "rlsRoles", "rlsMode"],
  resources: ["name", "companyId", "url", "description", "type", "active"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validData(collection: Collection, data: Record<string, unknown>): boolean {
  if (!Object.keys(data).length || Object.keys(data).some((key) => !fields[collection].includes(key))) return false;
  for (const [key, value] of Object.entries(data)) {
    if (key === "permissions") {
      if (!isRecord(value) || JSON.stringify(value).length > 20_000) return false;
      if (value.adminCompanyAccess !== undefined && !["all", "assigned"].includes(value.adminCompanyAccess as string)) return false;
      if (value.powerBiRlsRoles !== undefined && !validPowerBiRlsAssignments(value.powerBiRlsRoles)) return false;
      if (value.powerBiDynamicFilters !== undefined && !validDynamicRlsAssignments(value.powerBiDynamicFilters)) return false;
    } else if (key === "rlsRoles") {
      if (collection !== "dashboards" || !validPowerBiRlsRoles(value)) return false;
    } else if (["authorized", "active", "isDefault"].includes(key)) {
      if (typeof value !== "boolean") return false;
    } else if (key === "frameWidth") {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 48) return false;
    } else if (value === null) {
      if (!(collection === "users" && ["companyId", "defaultDashboardId"].includes(key)) &&
        !["description", "logoDataUrl"].includes(key)) return false;
    } else {
      if (typeof value !== "string" || value.length > (key === "logoDataUrl" ? 120_000 : 2_000)) return false;
    }
  }
  if (data.role !== undefined && !["user", "admin", "master_admin"].includes(data.role as string)) return false;
  if (collection === "dashboards" && data.displayMode !== undefined && !["fillViewport", "fitWidth"].includes(data.displayMode as string)) return false;
  if (collection === "dashboards" && data.rlsMode !== undefined && !["none", "static", "dynamic"].includes(data.rlsMode as string)) return false;
  if (collection === "dashboards" && data.frameColor !== undefined &&
    (typeof data.frameColor !== "string" || !/^#[0-9a-fA-F]{6}$/.test(data.frameColor))) return false;
  if (["name", "pbiGroupId", "pbiReportId", "url"].some((key) =>
    key in data && (typeof data[key] !== "string" || !(data[key] as string).trim()))) return false;
  if ("companyId" in data && data.companyId !== null &&
    (typeof data.companyId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(data.companyId))) return false;
  if (collection !== "users" && "companyId" in data && data.companyId === null) return false;
  if (["pbiGroupId", "pbiReportId"].some((key) => key in data &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data[key] as string))) return false;
  if (collection === "resources" && typeof data.url === "string") {
    try {
      const url = new URL(data.url);
      if (!(["https:", "http:"].includes(url.protocol))) return false;
    } catch { return false; }
  }
  if (collection === "companies" && data.logoDataUrl != null &&
    (typeof data.logoDataUrl !== "string" || !/^data:image\/(?:webp|png);base64,[A-Za-z0-9+/]+=*$/.test(data.logoDataUrl))) return false;
  return true;
}

async function mutate(request: NextRequest, operation: Operation) {
  const actor = await validateSession(request);
  if (!actor || !actor.authorized || !adminDb) {
    return NextResponse.json({ error: "Acesso negado" }, { status: 403 });
  }
  try {
    if (Number(request.headers.get("content-length")) > 160_000) {
      return NextResponse.json({ error: "Requisição muito grande" }, { status: 413 });
    }
    const rawBody = await request.text();
    if (rawBody.length > 160_000) {
      return NextResponse.json({ error: "Requisição muito grande" }, { status: 413 });
    }
    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
    }
    if (!isRecord(body) || !collections.has(body.collection as Collection)) {
      return NextResponse.json({ error: "Coleção inválida" }, { status: 400 });
    }
    const collection = body.collection as Collection;
    const isMaster = actor.role === "master_admin";
    const canEdit = actor.role === "admin" && actor.userData?.permissions &&
      isRecord(actor.userData.permissions) && actor.userData.permissions.canEdit === true;
    if ((collection === "users" || collection === "companies") ? !isMaster : !isMaster && !canEdit) {
      return NextResponse.json({ error: "Sem permissão para alterar esta coleção" }, { status: 403 });
    }
    if (collection === "users" && operation !== "PATCH") {
      return NextResponse.json({ error: "Operação inválida" }, { status: 400 });
    }
    const id = body.id;
    if (operation !== "POST" && (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id))) {
      return NextResponse.json({ error: "ID inválido" }, { status: 400 });
    }
    const data = body.data;
    if (operation !== "DELETE" && (!isRecord(data) || !validData(collection, data))) {
      return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
    }
    const changes = isRecord(data) ? data : {};
    if (collection === "dashboards" && !isMaster && ("rlsRoles" in changes || "rlsMode" in changes)) {
      return NextResponse.json({ error: "Apenas master admin pode configurar funções RLS" }, { status: 403 });
    }
    if (collection === "users" && typeof changes.companyId === "string" &&
      !(await adminDb.collection("companies").doc(changes.companyId).get()).exists) {
      return NextResponse.json({ error: "Empresa inválida" }, { status: 400 });
    }
    if (operation === "POST") {
      const required = collection === "companies" ? ["name", "pbiGroupId"]
        : collection === "dashboards" ? ["name", "companyId", "pbiReportId", "displayMode"]
          : ["name", "companyId", "url"];
      if (required.some((key) => typeof changes[key] !== "string" || !(changes[key] as string).trim())) {
        return NextResponse.json({ error: "Campos obrigatórios ausentes" }, { status: 400 });
      }
    }
    const ref = operation === "POST" ? adminDb.collection(collection).doc() : adminDb.collection(collection).doc(id as string);
    const existing = operation === "POST" ? null : await ref.get();
    if (operation !== "POST" && !existing?.exists) {
      return NextResponse.json({ error: "Registro não encontrado" }, { status: 404 });
    }
    const existingData = existing?.data();
    const effectiveRlsRoles = changes.rlsRoles ?? existingData?.rlsRoles;
    if (collection === "dashboards" && operation !== "DELETE" &&
      (changes.rlsMode ?? existingData?.rlsMode) === "static" &&
      (!Array.isArray(effectiveRlsRoles) || effectiveRlsRoles.length === 0)) {
      return NextResponse.json({ error: "Informe pelo menos uma função RLS para o modo estático" }, { status: 400 });
    }
    if (collection === "dashboards" && !isMaster &&
      (existingData?.rlsMode === "dynamic" || existingData?.rlsMode === "pending" || (Array.isArray(existingData?.rlsRoles) && existingData.rlsRoles.length > 0)) &&
      ((changes.pbiReportId !== undefined && changes.pbiReportId !== existingData.pbiReportId) ||
        (changes.companyId !== undefined && changes.companyId !== existingData.companyId) ||
        operation === "DELETE")) {
      return NextResponse.json({ error: "Apenas master admin pode alterar a origem de um dashboard com RLS" }, { status: 403 });
    }
    if (collection === "dashboards" || collection === "resources") {
      const companyId = changes.companyId ?? existing?.data()?.companyId;
      if (operation !== "DELETE" && (typeof companyId !== "string" || !(await adminDb.collection("companies").doc(companyId).get()).exists)) {
        return NextResponse.json({ error: "Empresa inválida" }, { status: 400 });
      }
      if (!isMaster) {
        const kind: CatalogKind = collection === "dashboards" ? "dashboard" : "resource";
        const profile = actor.userData as CatalogUser;
        const originalCompany = existing?.data()?.companyId;
        if (!canMutateCatalogItem(profile, kind, operation, ref.id,
          typeof originalCompany === "string" ? originalCompany : null,
          typeof companyId === "string" ? companyId : null)) {
          return NextResponse.json({ error: "Sem permissão para esta empresa ou item" }, { status: 403 });
        }
      }
    }
    const batch = adminDb.batch();
    const timestamp = FieldValue.serverTimestamp();
    if (operation === "POST") batch.set(ref, {
      ...changes,
      ...(collection === "dashboards" && changes.rlsMode === undefined ? { rlsMode: "pending", rlsRoles: [] } : {}),
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    if (operation === "PATCH") {
      const patch: Record<string, unknown> = { ...changes, updatedAt: timestamp };
      if (collection === "dashboards" &&
        ((changes.pbiReportId !== undefined && changes.pbiReportId !== existingData?.pbiReportId) ||
          (changes.companyId !== undefined && changes.companyId !== existingData?.companyId))) {
        patch.rlsMode = "pending";
        patch.rlsRoles = [];
      }
      if (collection === "users") {
        const stored = existing?.data() ?? {};
        const target = { ...stored, ...changes };
        if (accessSignature(stored) !== accessSignature(target)) {
          const previous = effectiveAccessProfile(stored);
          patch.accessTransition = accessSignature(previous) === accessSignature(target)
            ? FieldValue.delete()
            : {
                previous: accessFields(previous),
                effectiveAt: Timestamp.fromMillis(Date.now() + ACCESS_GRACE_MS),
              };
        }
      }
      batch.update(ref, patch);
    }
    if (operation === "DELETE") batch.delete(ref);
    const entity = ({ users: "USER", companies: "COMPANY", dashboards: "DASHBOARD", resources: "RESOURCE" } as const)[collection];
    const action = `${entity}_${operation === "POST" ? "CREATE" : operation === "PATCH" ? "UPDATE" : "DELETE"}`;
    batch.set(adminDb.collection("auditLogs").doc(), {
      action,
      actorUid: actor.uid,
      targetType: entity.toLowerCase(),
      targetId: ref.id,
      details: {
        changedFields: operation === "DELETE" ? [] : Object.keys(changes),
        companyId: changes.companyId ?? existing?.data()?.companyId ?? null,
      },
      createdAt: timestamp,
    });
    await batch.commit();
    return NextResponse.json({ id: ref.id });
  } catch (error) {
    console.error("[admin-records] Falha na alteração:", error);
    return NextResponse.json({ error: "Não foi possível salvar a alteração" }, { status: 500 });
  }
}

export const POST = (request: NextRequest) => mutate(request, "POST");
export const PATCH = (request: NextRequest) => mutate(request, "PATCH");
export const DELETE = (request: NextRequest) => mutate(request, "DELETE");
