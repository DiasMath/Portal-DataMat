import { NextResponse, type NextRequest } from "next/server";
import * as msal from "@azure/msal-node";
import { adminDb } from "@/lib/firebase-admin";
import { validateAuthorized } from "@/lib/auth-helpers";
import { canSeeCatalogItem, type CatalogUser } from "@/lib/catalog-access";
import { resolveDashboardDisplayMode } from "@/lib/powerbi-display-mode";
import { resolveFrameColor, resolveFrameWidth } from "@/lib/powerbi-frame";
import { resolvePowerBiRlsAccess } from "@/lib/powerbi-dynamic-rls";

const isDev = process.env.NODE_ENV !== "production";
const POWER_BI_REQUEST_TIMEOUT_MS = 20_000;

// Configuração MSAL / Power BI (mesma base da rota padrão)
const API_BASE_URL = process.env.PBI_API_BASE_URL;
let credentialClient: msal.ConfidentialClientApplication | undefined;

async function timed<T>(operation: Promise<T>): Promise<[T, number]> {
  const started = performance.now();
  const result = await operation;
  return [result, Math.round(performance.now() - started)];
}

async function getAccessToken() {
  try {
    const tenantId = process.env.PBI_TENANT_ID;
    const clientId = process.env.PBI_CLIENT_ID;
    const clientSecret = process.env.PBI_CLIENT_SECRET;
    if (!tenantId || !clientId || !clientSecret) {
      throw new Error("Credenciais Power BI não configuradas.");
    }
    credentialClient ??= new msal.ConfidentialClientApplication({
      auth: { clientId, clientSecret, authority: `${process.env.PBI_AUTHORITY_URL}${tenantId}` },
    });
    const response = await credentialClient.acquireTokenByClientCredential(
      { scopes: [process.env.PBI_SCOPE || ""] }
    );
    if (!response || !response.accessToken) {
      throw new Error("Falha ao adquirir token do Azure AD.");
    }
    return response.accessToken;
  } catch (error) {
    console.error("Erro em getAccessToken:", error);
    return null;
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ companyId: string; dashboardId: string }> }
) {
  const started = performance.now();
  const measurePerformance = request.nextUrl.searchParams.get("perf") === "1";
  // Em rotas dinâmicas do App Router, params é uma Promise em APIs.
  const { companyId, dashboardId } = await params;

  // Garante usuário autenticado/authorized
  const user = await validateAuthorized(request);
  const authorizationMs = Math.round(performance.now() - started);
  if (!user) {
    return NextResponse.json(
      { error: "Não autenticado ou não autorizado." },
      { status: 401 }
    );
  }

  if (!adminDb) {
    return NextResponse.json(
      { error: "Firebase Admin não configurado." },
      { status: 500 }
    );
  }

  try {
    // =========================================================================
    // 1) A TRAVA DE SEGURANÇA (PREVENÇÃO DE IDOR)
    // =========================================================================
    
    // validateAuthorized já releu o perfil no Firestore e aplicou a transição
    // de permissões. Reutilizar esse retrato evita ignorar o prazo de 10 s.
    if (!user.userData) {
      return NextResponse.json(
        { error: "Utilizador não encontrado na base de dados." },
        { status: 403 }
      );
    }

    const userData = user.userData as CatalogUser;
    if (!canSeeCatalogItem(userData, "dashboard", companyId, dashboardId)) {
      console.warn(`[SEGURANÇA] UID: ${user.uid} tentou acessar o dashboard ${dashboardId} da empresa ${companyId}`);
      return NextResponse.json({ error: "Acesso negado ao relatório." }, { status: 403 });
    }
    // =========================================================================

    // 2) Buscar empresa para obter o groupId (workspaceId do Power BI)
    const companyRef = adminDb.collection("companies").doc(companyId);
    const dashboardRef = adminDb.collection("dashboards").doc(dashboardId);
    // These requests are independent after catalog access has been checked.
    // Fetching the Azure token alongside Firestore avoids another network round trip.
    const [[companySnap, companyMs], [dashboardSnap, dashboardMs], [accessToken, azureMs]] = await Promise.all([
      timed(companyRef.get()),
      timed(dashboardRef.get()),
      timed(getAccessToken()),
    ]);

    if (!companySnap.exists || (companySnap.data()?.active === false && userData.role !== "master_admin" && userData.role !== "admin")) {
      return NextResponse.json(
        { error: "Empresa não encontrada." },
        { status: 404 }
      );
    }

    const companyData = companySnap.data() as {
      pbiGroupId?: string;
    };
    const groupId = companyData.pbiGroupId;

    if (!groupId) {
      return NextResponse.json(
        { error: "Empresa não possui groupId (workspaceId) configurado." },
        { status: 400 }
      );
    }

    // 3) Buscar dashboard para obter reportId

    if (!dashboardSnap.exists || (dashboardSnap.data()?.active === false && userData.role !== "master_admin" && userData.role !== "admin")) {
      return NextResponse.json(
        { error: "Dashboard não encontrado." },
        { status: 404 }
      );
    }

    const dashboardData = dashboardSnap.data() as {
      reportId?: string;
      pbiReportId?: string;
      companyId?: string;
      displayMode?: string;
      frameColor?: string;
      frameWidth?: number;
      rlsRoles?: string[];
      rlsMode?: string;
    };
    const reportId = dashboardData.reportId ?? dashboardData.pbiReportId;

    // Verificação extra de consistência: O dashboard pertence mesmo a esta empresa?
    if (dashboardData.companyId !== companyId) {
       return NextResponse.json(
        { error: "Este dashboard não pertence à empresa solicitada." },
        { status: 400 }
      );
    }

    if (!reportId) {
      return NextResponse.json(
        { error: "Dashboard não possui reportId/pbiReportId configurado." },
        { status: 400 }
      );
    }

    const rlsAccess = resolvePowerBiRlsAccess(
      dashboardData.rlsMode, dashboardData.rlsRoles,
      userData.permissions?.powerBiRlsRoles, userData.permissions?.powerBiDynamicFilters,
      dashboardId,
    );
    if (rlsAccess === undefined) {
      if (dashboardData.rlsMode === "pending") {
        return NextResponse.json({ error: "Aguardando leitura das funções RLS do Power BI. Atualize as funções na tela de Usuários." }, { status: 409 });
      }
      return NextResponse.json({ error: "Sem função de dados atribuída para este dashboard." }, { status: 403 });
    }

    // 4) Obter accessToken do Azure AD
    if (!accessToken) {
      return NextResponse.json(
        { error: "Falha na autenticação do Service Principal (Etapa A)" },
        { status: 500 }
      );
    }

    // 5) O token sem RLS não depende do datasetId e pode ser gerado
    // enquanto buscamos os detalhes do relatório.
    const upstreamSignal = () => AbortSignal.any([
      request.signal,
      AbortSignal.timeout(POWER_BI_REQUEST_TIMEOUT_MS),
    ]);
    const detailsUrl = `${API_BASE_URL}groups/${groupId}/reports/${reportId}`;
    const tokenUrl = `${API_BASE_URL}groups/${groupId}/reports/${reportId}/GenerateToken`;
    const requestEmbedToken = (identity?: { role: string; datasetId: string; customData?: string }) => timed(fetch(tokenUrl, {
      method: "POST",
      signal: upstreamSignal(),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accessLevel: "View",
        ...(identity ? {
          identities: [{
            username: user.uid,
            roles: [identity.role],
            datasets: [identity.datasetId],
            ...(identity.customData ? { customData: identity.customData } : {}),
          }],
        } : {}),
      }),
    }));

    const [[detailsResponse, detailsRequestMs], unrestrictedToken] = await Promise.all([
      timed(fetch(detailsUrl, {
        method: "GET",
        signal: upstreamSignal(),
        headers: { Authorization: `Bearer ${accessToken}` },
      })),
      rlsAccess === null ? requestEmbedToken() : Promise.resolve(null),
    ]);

    if (!detailsResponse.ok) {
      const errorBody = await detailsResponse.text();
      if (isDev) {
        console.error(
          "Erro da API Power BI (getReportDetails by dashboard):",
          errorBody
        );
      }
      throw new Error(
        `Falha ao obter detalhes do relatório: ${detailsResponse.statusText}`
      );
    }

    const detailsJson = await detailsResponse.json();
    const embedUrl = detailsJson.embedUrl;
    const embedReportId = detailsJson.id;
    const datasetId = detailsJson.datasetId;
    if (rlsAccess !== null && (typeof datasetId !== "string" || !/^[0-9a-f-]{36}$/i.test(datasetId))) {
      return NextResponse.json({ error: "Modelo semântico do relatório não identificado." }, { status: 502 });
    }

    // 6) Com RLS, o datasetId dos detalhes é obrigatório no token.
    let tokenResult = unrestrictedToken;
    if (!tokenResult) {
      if (rlsAccess === null) throw new Error("Token de incorporação indisponível.");
      tokenResult = await requestEmbedToken({
        role: rlsAccess.role,
        datasetId,
        customData: rlsAccess.customData,
      });
    }
    const [tokenResponse, tokenRequestMs] = tokenResult;

    if (!tokenResponse.ok) {
      const errorBody = await tokenResponse.text();
      if (isDev) {
        console.error(
          "ERRO CRÍTICO NA ETAPA B-2 (getEmbedToken by dashboard):",
          errorBody
        );
      }
      throw new Error("Falha ao gerar embed token");
    }

    const tokenJson = await tokenResponse.json();
    const embedToken = tokenJson.token;

    return NextResponse.json({
      accessToken: embedToken,
      embedUrl,
      embedReportId,
      displayMode: resolveDashboardDisplayMode(dashboardData.displayMode),
      frameColor: resolveFrameColor(dashboardData.frameColor),
      frameWidth: resolveFrameWidth(dashboardData.frameWidth),
    }, { headers: {
      "Cache-Control": "private, no-store",
      ...(measurePerformance ? { "Server-Timing": [
        `authorization;dur=${authorizationMs}`,
        `company;dur=${companyMs}`,
        `dashboard;dur=${dashboardMs}`,
        `azure;dur=${azureMs}`,
        `report;dur=${detailsRequestMs}`,
        `embedToken;dur=${tokenRequestMs}`,
        `total;dur=${Math.round(performance.now() - started)}`,
      ].join(", ") } : {}),
    } });
  } catch (error) {
    console.error("Erro geral no handler da API por dashboard:", error);
    if (error instanceof Error && error.name === "TimeoutError") {
      return NextResponse.json(
        { error: "O Power BI demorou demais para responder. Tente abrir o relatório novamente." },
        { status: 504, headers: { "Cache-Control": "private, no-store" } }
      );
    }
    const errorMessage =
      error instanceof Error ? error.message : "Erro interno desconhecido";
    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
