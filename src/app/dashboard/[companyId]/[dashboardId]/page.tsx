"use client";

import { useEffect, useState } from "react";
import dynamicImport from "next/dynamic";
import type { IEmbedConfiguration } from "powerbi-client";
import { useParams } from "next/navigation";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { useAuth } from "@/contexts/AuthContext";
import { BrandLoadingGate } from "@/components/brand/BrandLoadingGate";

// Desabilita pré-renderização estática desta página
export const dynamic = "force-dynamic";

// Importação dinâmica para evitar erro "self is not defined" no SSR
const PowerBIEmbed = dynamicImport(
  () => import("powerbi-client-react").then((mod) => mod.PowerBIEmbed),
  { ssr: false }
);

const isDev = process.env.NODE_ENV !== "production";

interface EmbedInfo {
  accessToken: string;
  embedUrl: string;
  embedReportId: string;
}

function CompanyDashboardEmbedPage() {
  const { isMasterAdmin, userData } = useAuth();
  const params = useParams<{ companyId: string; dashboardId: string }>();

  const [embedConfig, setEmbedConfig] = useState<IEmbedConfiguration | null>(null);
  const [mobileLayoutFallback, setMobileLayoutFallback] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const phonePortrait = window.matchMedia("(max-width: 640px) and (orientation: portrait)");
    let active = true;
    const updateLayout = async () => {
      const { models } = await import("powerbi-client");
      if (!active) return;
      const layoutType = phonePortrait.matches && !mobileLayoutFallback
        ? models.LayoutType.MobilePortrait
        : models.LayoutType.Master;
      setEmbedConfig((current) => current && current.settings?.layoutType !== layoutType
        ? { ...current, settings: { ...current.settings, layoutType } }
        : current);
    };

    phonePortrait.addEventListener("change", updateLayout);
    return () => {
      active = false;
      phonePortrait.removeEventListener("change", updateLayout);
    };
  }, [mobileLayoutFallback]);

  useEffect(() => {
    if (!params?.companyId || !params?.dashboardId || !userData) return;

    async function fetchEmbedInfo() {
      try {
        setLoading(true);
        setError(null);
        setMobileLayoutFallback(false);

        // --- VALIDAÇÃO DE PERMISSÕES ANTES DE CARREGAR O RELATÓRIO ---
        let hasAccess = false;

        if (isMasterAdmin) {
          hasAccess = true;
        } else {
          const canViewList = userData?.permissions?.canViewDashboardList;
          const companyAccess = userData?.permissions?.allowedDashboards?.[params.companyId];
          const hasGranularAccess = companyAccess === "all" || (Array.isArray(companyAccess) && companyAccess.includes(params.dashboardId));

          if (canViewList) {
            // Se ele TEM acesso à lista, ele pode ver qualquer dashboard
            hasAccess = true;
          } else if (hasGranularAccess) {
            // Se ele tem permissão granular para este dashboard específico, tem acesso
            hasAccess = true;
          } else {
            // Se ele NÃO tem acesso à lista nem granular, é um utilizador operacional de acesso direto
            // Regra 1: Só pode aceder se o link for da própria empresa dele
            if (params.companyId === userData?.companyId) {
              if (userData?.defaultDashboardId) {
                // Regra 2: Se lhe foi atribuído um painel fixo, ele SÓ pode ver esse painel
                hasAccess = params.dashboardId === userData.defaultDashboardId;
              } else {
                // Regra 3: Se não tem painel fixo, ele foi redirecionado para o padrão da empresa, logo tem acesso
                hasAccess = true;
              }
            }
          }
        }

        if (!hasAccess) {
          setError("Acesso Negado: Você não tem permissão para visualizar este dashboard.");
          setLoading(false);
          return;
        }
        // --------------------------------------------------------------

        const { models } = await import("powerbi-client");

        const response = await fetch(
          `/api/powerbi/get-embed-info/${params.companyId}/${params.dashboardId}`
        );

        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(
            errorData.error || `Falha ao buscar dados: ${response.statusText}`
          );
        }

        const data: EmbedInfo = await response.json();

        const config: IEmbedConfiguration = {
          type: "report",
          tokenType: models.TokenType.Embed,
          accessToken: data.accessToken,
          embedUrl: data.embedUrl,
          id: data.embedReportId,
          settings: {
            layoutType: window.matchMedia("(max-width: 640px) and (orientation: portrait)").matches
              ? models.LayoutType.MobilePortrait
              : models.LayoutType.Master,
            panes: {
              pageNavigation: { visible: false },
              filters: { visible: true },
            },
            bars: {
              actionBar: { visible: false },
              statusBar: { visible: false },
            },
          },
        };

        setEmbedConfig(config);
      } catch (err) {
        const errorMessage =
          err instanceof Error ? err.message : "Erro desconhecido";
        console.error("Erro ao incorporar relatório:", errorMessage);
        setError(`Erro ao carregar relatório: ${errorMessage}`);
      } finally {
        setLoading(false);
      }
    }

    fetchEmbedInfo();

  }, [params?.companyId, params?.dashboardId, isMasterAdmin, userData]);

  return (
    <BrandLoadingGate pending={loading} label="Carregando relatório">
      {error ? (
        <div className="mt-16 flex h-[calc(100vh-4rem)] w-full items-center justify-center bg-background">
          <div className="text-center space-y-6 max-w-md px-4">
            <div className="w-24 h-24 mx-auto rounded-full bg-gradient-to-br from-red-500/10 to-red-500/5 border border-red-500/20 flex items-center justify-center">
              <svg className="w-12 h-12 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
            </div>
            <div className="space-y-2">
              <h2 className="text-xl font-sans font-bold text-foreground">Acesso Restrito</h2>
              <p className="text-muted-foreground font-sans text-sm leading-relaxed">{error}</p>
            </div>
            <button
              onClick={() => window.history.back()}
              className="px-6 py-2 rounded-lg border border-border text-muted-foreground hover:border-primary hover:text-primary transition-colors font-sans text-sm"
            >
              Voltar
            </button>
          </div>
        </div>
      ) : embedConfig ? (
        <div className="relative h-dvh w-full overflow-x-auto overflow-y-hidden">
          {mobileLayoutFallback && (
            <p className="absolute bottom-3 left-3 z-10 rounded-md border border-white/15 bg-[#171719]/90 px-3 py-2 text-xs text-[#f1e8d9] shadow-lg sm:hidden" role="status">
              Este relatório não tem layout móvel. Deslize para os lados para explorar.
            </p>
          )}
          <PowerBIEmbed
            key={embedConfig.settings?.layoutType}
            embedConfig={embedConfig}
            eventHandlers={new Map([
              [
                "loaded",
                () => {
                  if (isDev) {
                    console.log("Relatório carregado.");
                  }
                },
              ],
              ["error", (event?: { detail?: unknown }) => {
                const detail = event?.detail;
                const message = detail && typeof detail === "object" && "message" in detail
                  ? detail.message
                  : undefined;
                if (message === "mobileLayoutError") {
                  setMobileLayoutFallback(true);
                  return;
                }
                console.error("Erro do Power BI:", detail);
              }],
            ])}
            cssClassName={mobileLayoutFallback ? "h-full w-full min-w-[960px] sm:min-w-0" : "h-full w-full"}
          />
        </div>
      ) : null}
    </BrandLoadingGate>
  );
}

export default function ProtectedCompanyDashboardEmbedPage() {
  return (
    <ProtectedRoute requireModule="dashboard">
      <CompanyDashboardEmbedPage />
    </ProtectedRoute>
  );
}

