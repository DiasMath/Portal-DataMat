import { NextRequest, NextResponse } from "next/server";
import * as msal from "@azure/msal-node";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { reportRolesFromScan, roleNamesFromFabricDefinition, type ScannedWorkspace } from "@/lib/powerbi-rls-scan";

export const maxDuration = 60;
const POWER_BI_API = "https://api.powerbi.com/v1.0/myorg";
const FABRIC_API = "https://api.fabric.microsoft.com/v1";
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function powerBiJson<T>(url: string, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`Power BI respondeu ${response.status}`);
  return await response.json() as T;
}

async function scanWorkspaces(ids: string[], token: string): Promise<ScannedWorkspace[]> {
  const scan = await powerBiJson<{ id?: string }>(`${POWER_BI_API}/admin/workspaces/getInfo?datasetSchema=true`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaces: ids }),
  });
  if (!scan.id || !GUID.test(scan.id)) throw new Error("Power BI não iniciou a leitura de metadados");
  for (let attempt = 0; attempt < 14; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const result = await powerBiJson<{ status?: string }>(`${POWER_BI_API}/admin/workspaces/scanStatus/${scan.id}`, token);
    if (result.status === "Failed") throw new Error("Power BI não concluiu a leitura de metadados");
    if (result.status === "Succeeded") {
      const payload = await powerBiJson<{ workspaces?: ScannedWorkspace[] }>(`${POWER_BI_API}/admin/workspaces/scanResult/${scan.id}`, token);
      if (!Array.isArray(payload.workspaces)) throw new Error("Power BI devolveu metadados incompletos");
      return payload.workspaces;
    }
  }
  throw new Error("A leitura de metadados demorou demais; tente atualizar novamente");
}

async function fabricRoles(workspaceId: string, datasetId: string, token: string): Promise<string[] | null> {
  const headers = { Authorization: `Bearer ${token}` };
  const response = await fetch(`${FABRIC_API}/workspaces/${workspaceId}/semanticModels/${datasetId}/getDefinition?format=TMDL`, {
    method: "POST", headers, cache: "no-store", signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 200) return roleNamesFromFabricDefinition(await response.json());
  if (response.status !== 202) return null;
  const operationId = response.headers.get("x-ms-operation-id");
  if (!operationId || !GUID.test(operationId)) return null;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const state = await fetch(`${FABRIC_API}/operations/${operationId}`, {
      headers, cache: "no-store", signal: AbortSignal.timeout(12_000),
    });
    if (!state.ok) return null;
    const result = await state.json() as { status?: string };
    if (result.status === "Failed") return null;
    if (result.status !== "Succeeded") continue;
    const outcome = await fetch(`${FABRIC_API}/operations/${operationId}/result`, {
      headers, cache: "no-store", signal: AbortSignal.timeout(12_000),
    });
    return outcome.ok ? roleNamesFromFabricDefinition(await outcome.json()) : null;
  }
  return null;
}

export async function POST(request: NextRequest) {
  const actor = await validateMasterAdmin(request);
  if (!actor) return NextResponse.json({ error: "Acesso negado" }, { status: 403 });
  if (!adminDb) return NextResponse.json({ error: "Serviço indisponível" }, { status: 503 });
  const { PBI_TENANT_ID, PBI_CLIENT_ID, PBI_CLIENT_SECRET, PBI_AUTHORITY_URL, PBI_SCOPE } = process.env;
  if (!PBI_TENANT_ID || !PBI_CLIENT_ID || !PBI_CLIENT_SECRET) {
    return NextResponse.json({ error: "Integração Power BI não configurada" }, { status: 503 });
  }
  try {
    const [companies, dashboards] = await Promise.all([
      adminDb.collection("companies").get(),
      adminDb.collection("dashboards").get(),
    ]);
    const workspaceByCompany = new Map(companies.docs.map((doc) => [doc.id, doc.data().pbiGroupId as unknown]));
    const workspaceIds = [...new Set(dashboards.docs.map((doc) => workspaceByCompany.get(doc.data().companyId)))]
      .filter((id): id is string => typeof id === "string" && GUID.test(id));
    if (!workspaceIds.length) return NextResponse.json({ updated: 0, warnings: [] });

    const cca = new msal.ConfidentialClientApplication({
      auth: { clientId: PBI_CLIENT_ID, clientSecret: PBI_CLIENT_SECRET,
        authority: `${PBI_AUTHORITY_URL || "https://login.microsoftonline.com/"}${PBI_TENANT_ID}` },
    });
    const token = await cca.acquireTokenByClientCredential({ scopes: [PBI_SCOPE || "https://analysis.windows.net/powerbi/api/.default"] });
    if (!token?.accessToken) throw new Error("Não foi possível autenticar no Power BI");

    const scanned: ScannedWorkspace[] = [];
    for (let start = 0; start < workspaceIds.length; start += 100) {
      scanned.push(...await scanWorkspaces(workspaceIds.slice(start, start + 100), token.accessToken));
    }
    const workspaceMap = new Map(scanned.map((workspace) => [workspace.id?.toLowerCase(), workspace]));
    const warnings: string[] = [];
    let fabricToken: string | null = null;
    const fabricCache = new Map<string, string[] | null>();
    let updated = 0;
    let batch = adminDb.batch();
    let pending = 0;
    for (const dashboard of dashboards.docs) {
      const data = dashboard.data();
      const workspaceId = workspaceByCompany.get(data.companyId);
      const workspace = typeof workspaceId === "string" ? workspaceMap.get(workspaceId.toLowerCase()) : undefined;
      if (!workspace || typeof data.pbiReportId !== "string" || !GUID.test(data.pbiReportId)) {
        warnings.push(`${data.name || dashboard.id}: relatório ou workspace não encontrado`);
        continue;
      }
      const discovered = reportRolesFromScan(workspace, data.pbiReportId);
      let roles: string[] | null = discovered.status === "found" ? discovered.roles : null;
      if (roles === null && discovered.status === "incomplete" && discovered.rolesRequired && discovered.datasetId) {
        const cacheKey = `${workspace.id}/${discovered.datasetId}`.toLowerCase();
        if (!fabricCache.has(cacheKey)) {
          try {
            if (!fabricToken) {
              const fabricAuth = await cca.acquireTokenByClientCredential({ scopes: ["https://api.fabric.microsoft.com/.default"] });
              fabricToken = fabricAuth?.accessToken ?? null;
            }
            fabricCache.set(cacheKey, fabricToken && workspace.id
              ? await fabricRoles(workspace.id, discovered.datasetId, fabricToken) : null);
          } catch (fabricError) {
            console.error("[rls-sync] Falha ao ler definição Fabric:", fabricError instanceof Error ? fabricError.message : fabricError);
            fabricCache.set(cacheKey, null);
          }
        }
        roles = fabricCache.get(cacheKey) ?? null;
      }
      if (discovered.status === "incomplete" && discovered.rolesRequired && roles?.length === 0) roles = null;
      if (roles === null) {
        const datasetMissing = discovered.status === "incomplete" && discovered.datasetId &&
          !workspace.datasets?.some((dataset) => dataset.id?.toLowerCase() === discovered.datasetId?.toLowerCase());
        warnings.push(datasetMissing
          ? `${data.name || dashboard.id}: modelo semântico não encontrado no workspace do Power BI`
          : `${data.name || dashboard.id}: funções não disponíveis nos metadados do Power BI`);
        continue;
      }
      if (!roles.length && (data.rlsMode === "dynamic" || data.rlsMode === "static" || data.rlsRoles?.length)) {
        warnings.push(`${data.name || dashboard.id}: nenhuma função encontrada; restrição anterior preservada`);
        continue;
      }
      const mode = data.rlsMode === "dynamic" && roles.includes("PortalAcesso")
        ? "dynamic" : roles.length ? "static" : "none";
      if (data.rlsMode !== mode || JSON.stringify(data.rlsRoles ?? []) !== JSON.stringify(roles)) {
        batch.update(dashboard.ref, { rlsMode: mode, rlsRoles: roles });
        updated += 1;
        pending += 1;
        if (pending === 400) {
          await batch.commit();
          batch = adminDb.batch();
          pending = 0;
        }
      }
    }
    if (pending) await batch.commit();
    if (updated) {
      try {
        await adminDb.collection("auditLogs").add({
          action: "POWER_BI_RLS_SYNC",
          actorUid: actor.uid,
          targetType: "dashboard",
          targetId: "all",
          details: { updated, warnings: warnings.length },
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch (auditError) {
        console.error("[rls-sync] Falha ao registrar auditoria:", auditError);
      }
    }
    return NextResponse.json({ updated, warnings }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[rls-sync] Falha ao ler metadados Power BI:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Não foi possível ler as funções RLS. Confira as permissões de leitura de metadados do Power BI e tente novamente." }, { status: 502 });
  }
}
