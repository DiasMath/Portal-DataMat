"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import dynamicImport from "next/dynamic";
import type { IEmbedConfiguration } from "powerbi-client";
import { useParams } from "next/navigation";
import { RotateCw } from "lucide-react";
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

const portraitPhoneQuery = "(max-width: 640px) and (orientation: portrait)";
function subscribePortraitPhone(onChange: () => void) {
  const media = window.matchMedia(portraitPhoneQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
function getPortraitPhone() {
  return window.matchMedia(portraitPhoneQuery).matches;
}
function getServerPortraitPhone() {
  return false;
}

function CompanyDashboardEmbedPage() {
  const { isMasterAdmin, userData } = useAuth();
  const params = useParams<{ companyId: string; dashboardId: string }>();

  const [embedConfig, setEmbedConfig] = useState<IEmbedConfiguration | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const phonePortrait = useSyncExternalStore(subscribePortraitPhone, getPortraitPhone, getServerPortraitPhone);
  const [rotationDismissed, setRotationDismissed] = useState(false);
  const [rotationPending, setRotationPending] = useState(false);
  const [rotationError, setRotationError] = useState(false);
  const ownsFullscreen = useRef(false);
  const ownsOrientationLock = useRef(false);

  useEffect(() => {
    return () => {
      if (ownsOrientationLock.current) screen.orientation.unlock();
      if (ownsFullscreen.current && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
    };
  }, []);

  const openLandscape = async () => {
    setRotationPending(true);
    setRotationError(false);
    try {
      const orientation = screen.orientation as ScreenOrientation & { lock?: (type: "landscape") => Promise<void> };
      if (!document.documentElement.requestFullscreen || !orientation?.lock) {
        throw new Error("Bloqueio de orientação indisponível");
      }
      await document.documentElement.requestFullscreen();
      ownsFullscreen.current = true;
      await orientation.lock("landscape");
      ownsOrientationLock.current = true;
    } catch {
      if (ownsFullscreen.current && document.fullscreenElement) {
        await document.exitFullscreen().catch(() => undefined);
      }
      ownsFullscreen.current = false;
      setRotationError(true);
    } finally {
      setRotationPending(false);
    }
  };

  useEffect(() => {
    if (!params?.companyId || !params?.dashboardId || !userData) return;

    async function fetchEmbedInfo() {
      try {
        setLoading(true);
        setError(null);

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
            layoutType: models.LayoutType.Master,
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
          {phonePortrait && rotationDismissed && (
            <p className="absolute bottom-3 left-3 z-10 rounded-md border border-white/15 bg-[#171719]/90 px-3 py-2 text-xs text-[#f1e8d9] shadow-lg sm:hidden" role="status">
              Deslize para os lados para explorar o relatório.
            </p>
          )}
          <PowerBIEmbed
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
              ["error", (event?: { detail?: unknown }) => console.error("Erro do Power BI:", event?.detail)],
            ])}
            cssClassName="h-full w-full min-w-[960px] sm:min-w-0"
          />
          {phonePortrait && !rotationDismissed && (
            <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#171719]/95 px-5 text-[#f1e8d9] sm:hidden">
              <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#242326] p-6 text-center shadow-2xl">
                <RotateCw className="mx-auto mb-4 size-10 text-[#ffb03f]" aria-hidden="true" />
                <h2 className="text-xl font-semibold">Veja o relatório na horizontal</h2>
                <p className="mt-3 text-sm leading-relaxed text-[#c9c1b5]">
                  Este Power BI foi feito para telas largas. Gire o celular para ler os dados com mais conforto.
                </p>
                {rotationError && (
                  <p className="mt-3 text-xs text-[#ffb03f]" role="status">
                    O navegador não girou a tela automaticamente. Gire o aparelho manualmente.
                  </p>
                )}
                <button type="button" onClick={() => void openLandscape()} disabled={rotationPending} className="mt-6 w-full rounded-lg bg-[#ffb03f] px-4 py-3 text-sm font-semibold text-[#171719] disabled:opacity-60">
                  {rotationPending ? "Abrindo..." : "Girar e abrir em tela cheia"}
                </button>
                <button type="button" onClick={() => setRotationDismissed(true)} className="mt-3 w-full rounded-lg border border-white/20 px-4 py-3 text-sm text-[#f1e8d9]">
                  Continuar na vertical
                </button>
                <button type="button" onClick={() => window.history.back()} className="mt-4 text-xs text-[#c9c1b5] underline underline-offset-4">
                  Voltar aos dashboards
                </button>
              </div>
            </div>
          )}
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

