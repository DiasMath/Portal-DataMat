"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamicImport from "next/dynamic";
import { useParams } from "next/navigation";
import type { Embed, IEmbedConfiguration, Report } from "powerbi-client";
import { BackgroundType, DisplayOption, LayoutType, PageSizeType, TokenType, type ICustomPageSize } from "powerbi-models";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { useAuth } from "@/contexts/AuthContext";
import { canSeeCatalogItem } from "@/lib/catalog-access";
import { BrandLoadingGate } from "@/components/brand/BrandLoadingGate";
import { MobileLandscapePrompt } from "@/components/powerbi/MobileLandscapePrompt";
import type { DashboardDisplayMode } from "@/lib/powerbi-display-mode";
import { DEFAULT_FRAME_COLOR, DEFAULT_FRAME_WIDTH, resolveFrameColor, resolveFrameWidth } from "@/lib/powerbi-frame";

const PowerBIEmbed = dynamicImport(
  () => import("powerbi-client-react").then((module) => module.PowerBIEmbed),
  { ssr: false },
);

type EmbedInfo = { accessToken: string; embedUrl: string; embedReportId: string; displayMode: DashboardDisplayMode; frameColor?: string; frameWidth?: number };
type ReportPage = { name: string; width: number; height: number };

// Power BI does not expose the inner scroll position of its cross-origin iframe.
// Pages designed taller than 4:3 keep Power BI's native width fit and scrolling.
const MAX_FILL_HEIGHT_TO_WIDTH = 0.75;

function ResponsiveReport() {
  const { userData } = useAuth();
  const { companyId, dashboardId } = useParams<{ companyId: string; dashboardId: string }>();
  const permitted = Boolean(userData && canSeeCatalogItem(userData, "dashboard", companyId, dashboardId));
  const [config, setConfig] = useState<IEmbedConfiguration>();
  const [error, setError] = useState<string>();
  const [ready, setReady] = useState(false);
  const [pages, setPages] = useState<ReportPage[]>([]);
  const [activePage, setActivePage] = useState<string>();
  const [displayMode, setDisplayMode] = useState<DashboardDisplayMode>("fillViewport");
  const [frameColor, setFrameColor] = useState(DEFAULT_FRAME_COLOR);
  const [frameWidth, setFrameWidth] = useState(DEFAULT_FRAME_WIDTH);
  const reportRef = useRef<Report | null>(null);
  const layoutRef = useRef<LayoutType>(LayoutType.Master);
  const currentPage = pages.find((page) => page.name === activePage);
  const regularPage = Boolean(currentPage?.width && currentPage.height && currentPage.height / currentPage.width <= MAX_FILL_HEIGHT_TO_WIDTH);

  useEffect(() => {
    if (!permitted) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/powerbi/get-embed-info/${encodeURIComponent(companyId)}/${encodeURIComponent(dashboardId)}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`Não foi possível abrir o relatório (HTTP ${response.status}).`);
        const data = await response.json() as EmbedInfo;
        if (cancelled) return;
        setDisplayMode(data.displayMode);
        setFrameColor(resolveFrameColor(data.frameColor));
        setFrameWidth(resolveFrameWidth(data.frameWidth));
        layoutRef.current = LayoutType.Master;
        setReady(false);
        setConfig({
          type: "report",
          tokenType: TokenType.Embed,
          accessToken: data.accessToken,
          embedUrl: data.embedUrl,
          id: data.embedReportId,
          ...(data.displayMode === "fitWidth" ? { pageView: "fitToWidth" as const } : {}),
          settings: {
            layoutType: LayoutType.Master,
            background: BackgroundType.Transparent,
            panes: { pageNavigation: { visible: false }, filters: { visible: true, expanded: false } },
            bars: { actionBar: { visible: false }, statusBar: { visible: false } },
          },
        });
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Falha ao carregar relatório.");
      }
    })();
    return () => { cancelled = true; };
  }, [companyId, dashboardId, permitted]);

  useEffect(() => {
    if (!ready || !reportRef.current || displayMode !== "fillViewport" || !currentPage) return;
    const report = reportRef.current;
    if (regularPage || !currentPage.width || !currentPage.height) {
      if (layoutRef.current === LayoutType.Master) return;
      void report.switchLayout(LayoutType.Master).catch(() => {
        setError("Não foi possível ajustar a página do Power BI.");
      });
      layoutRef.current = LayoutType.Master;
      return;
    }
    void report.updateSettings({
      layoutType: LayoutType.Custom,
      customLayout: {
        displayOption: DisplayOption.FitToWidth,
        pageSize: { type: PageSizeType.Custom, width: currentPage.width, height: currentPage.height } as ICustomPageSize,
        pagesLayout: {},
      },
    }).then(() => {
      layoutRef.current = LayoutType.Custom;
    }).catch(() => {
      void report.switchLayout(LayoutType.Master);
      setError("Não foi possível ajustar a página alta do Power BI.");
    });
  }, [activePage, currentPage, displayMode, ready, regularPage]);

  const onLoaded = useCallback(async (_event?: unknown, embedded?: Embed) => {
    const report = (embedded ?? reportRef.current) as Report | null;
    if (!report) return;
    reportRef.current = report;
    try {
      const available = await report.getPages();
      setPages(available.map((page) => ({
        name: page.name,
        width: page.defaultSize?.width || 0,
        height: page.defaultSize?.height || 0,
      })));
      const publishedPage = await report.getActivePage();
      setActivePage(publishedPage?.name ?? available[0]?.name);
      setReady(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível identificar os visuais.");
    }
  }, []);

  const handlers = useMemo(() => new Map([
    ["loaded", onLoaded],
    ["pageChanged", (event?: { detail?: { newPage?: { name?: string } } }) => {
      const name = event?.detail?.newPage?.name;
      if (name) setActivePage(name);
    }],
    ["error", () => setError("O Power BI informou um erro ao renderizar o relatório.")],
  ]), [onLoaded]);

  if (!permitted) return <main className="px-6 pt-24 text-sm text-muted-foreground">Você não tem permissão para acessar este relatório.</main>;

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-[#171719] text-[#f1e8d9]">
      <div className="absolute inset-0 flex overflow-hidden" style={{ backgroundColor: frameColor }}>
        <div aria-hidden="true" className="shrink-0" style={{ width: frameWidth }} />
        <div className="min-w-0 flex-1">
          {config && <div className="h-full w-full">
            <PowerBIEmbed embedConfig={config} getEmbeddedComponent={(component) => { reportRef.current = component as Report; }} eventHandlers={handlers} cssClassName="h-full w-full" />
          </div>}
        </div>
        <div aria-hidden="true" className="shrink-0" style={{ width: frameWidth }} />
      </div>
      <div className="pointer-events-none absolute inset-0 z-30">
        <BrandLoadingGate pending={!ready && !error} label="Carregando relatório"><></></BrandLoadingGate>
      </div>
      {error && <p className="absolute bottom-3 left-3 z-20 rounded-md bg-[#171719] px-3 py-2 text-sm text-red-300" role="alert">{error}</p>}
      <MobileLandscapePrompt />
    </main>
  );
}

export default function ProtectedResponsiveReport() {
  return <ProtectedRoute requireModule="dashboard"><ResponsiveReport /></ProtectedRoute>;
}
