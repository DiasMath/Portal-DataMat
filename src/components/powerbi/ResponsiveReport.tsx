"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamicImport from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { Embed, IEmbedConfiguration, Report } from "powerbi-client";
import { LayoutType, TokenType } from "powerbi-models";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { useAuth } from "@/contexts/AuthContext";
import { canSeeCatalogItem } from "@/lib/catalog-access";
import { BrandLoadingGate } from "@/components/brand/BrandLoadingGate";
import { MobileLandscapePrompt } from "@/components/powerbi/MobileLandscapePrompt";
import finOverviewProfile from "@/lib/powerbi-profiles/fin-overview.json";
import type { DashboardDisplayMode } from "@/lib/powerbi-display-mode";

const PowerBIEmbed = dynamicImport(
  () => import("powerbi-client-react").then((module) => module.PowerBIEmbed),
  { ssr: false },
);

type EmbedInfo = { accessToken: string; embedUrl: string; embedReportId: string; displayMode: DashboardDisplayMode };
type ReportPage = { name: string; displayName: string; width: number; height: number };

// Give Power BI the actual container width so it can fit the published page.
// DevTools device emulation must use DPR 1 for accurate iframe measurements;
// at DPR 2, Chromium gives this cross-origin iframe half the CSS viewport.
const EVALUATION_STRIP_HEIGHT = 40;
const DEFAULT_PAGE_WIDTH = 1600;
const DEFAULT_PAGE_HEIGHT = 900;
const AUTO_OVERFLOW_TOLERANCE = 1.1;

function ResponsiveReport() {
  const { userData } = useAuth();
  const { companyId, dashboardId } = useParams<{ companyId: string; dashboardId: string }>();
  const permitted = Boolean(userData && canSeeCatalogItem(userData, "dashboard", companyId, dashboardId));
  const [config, setConfig] = useState<IEmbedConfiguration>();
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState("Carregando relatório");
  const [pages, setPages] = useState<ReportPage[]>([]);
  const [activePage, setActivePage] = useState<string>();
  const [displayMode, setDisplayMode] = useState<DashboardDisplayMode>("auto");
  const [manualStretch, setManualStretch] = useState<boolean | null>(null);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [embedVersion, setEmbedVersion] = useState(0);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [interactions, setInteractions] = useState(0);
  const [visualCount, setVisualCount] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const reportRef = useRef<Report | null>(null);
  const targetPageRef = useRef<string | undefined>(undefined);
  const currentPage = pages.find((page) => page.name === activePage);
  const sourceWidth = currentPage?.width ?? DEFAULT_PAGE_WIDTH;
  const sourceHeight = currentPage?.height ?? DEFAULT_PAGE_HEIGHT;
  const scaleX = containerSize.width / sourceWidth;
  const fittedHeight = containerSize.width * sourceHeight / sourceWidth + EVALUATION_STRIP_HEIGHT;
  const scaleY = containerSize.height / fittedHeight;
  const autoStretch = containerSize.height > 0 && fittedHeight <= containerSize.height * AUTO_OVERFLOW_TOLERANCE;
  const stretched = manualStretch ?? (displayMode === "fillViewport" || (displayMode === "auto" && autoStretch));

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
        setManualStretch(null);
        setConfig({
          type: "report",
          tokenType: TokenType.Embed,
          accessToken: data.accessToken,
          embedUrl: data.embedUrl,
          id: data.embedReportId,
          pageView: "fitToWidth",
          settings: {
            layoutType: LayoutType.Master,
            panes: { pageNavigation: { visible: false }, filters: { visible: data.displayMode === "fitWidth" } },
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
    if (!permitted || !containerRef.current) return;
    const element = containerRef.current;
    const measure = () => {
      const bounds = element.getBoundingClientRect();
      setContainerSize({ width: Math.floor(bounds.width), height: Math.floor(bounds.height) });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    measure();
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [permitted]);

  useEffect(() => {
    if (status !== "Relatório carregado" || !reportRef.current) return;
    void reportRef.current.updateSettings({ panes: { filters: { visible: !stretched } } }).catch(() => {
      setError("Não foi possível atualizar o painel de filtros do Power BI.");
    });
  }, [activePage, status, stretched]);

  const onLoaded = useCallback(async (_event?: unknown, embedded?: Embed) => {
    const report = (embedded ?? reportRef.current) as Report | null;
    if (!report) return;
    reportRef.current = report;
    try {
      setStatus("Identificando páginas e visuais");
      const available = await report.getPages();
      setPages(available.map((page) => ({
        name: page.name,
        displayName: page.displayName,
        width: page.defaultSize?.width || DEFAULT_PAGE_WIDTH,
        height: page.defaultSize?.height || DEFAULT_PAGE_HEIGHT,
      })));
      const publishedPage = await report.getActivePage();
      const finOverview = companyId === finOverviewProfile.companyId && dashboardId === finOverviewProfile.dashboardId
        ? available.find((page) => page.name === finOverviewProfile.pageName)
        : undefined;
      const target = available.find((page) => page.name === targetPageRef.current) ?? finOverview ?? publishedPage ?? available[0];
      if (target) {
        if (target.name !== publishedPage?.name) await report.setPage(target.name);
        setActivePage(target.name);
        const visuals = await target.getVisuals().catch(() => []);
        setVisualCount(visuals.length);
      }
      targetPageRef.current = undefined;
      setStatus("Relatório carregado");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível identificar os visuais.");
    }
  }, [companyId, dashboardId]);

  const reopen = useCallback((pageName: string, shouldStretch: boolean) => {
    targetPageRef.current = pageName;
    reportRef.current = null;
    setError(undefined);
    setActivePage(pageName);
    setManualStretch(shouldStretch);
    setConfig((previous) => previous ? {
      ...previous,
      settings: {
        ...previous.settings,
        panes: { ...previous.settings?.panes, filters: { visible: !shouldStretch } },
      },
    } : previous);
    setControlsOpen(false);
    setStatus("Reabrindo relatório");
    setEmbedVersion((version) => version + 1);
  }, []);

  const navigate = useCallback(async (name: string) => {
    const report = reportRef.current;
    if (!report) return;
    try {
      await report.setPage(name);
      setManualStretch(null);
      setActivePage(name);
      setControlsOpen(false);
    } catch {
      setError("Não foi possível mudar a página do relatório.");
    }
  }, []);

  const handlers = useMemo(() => new Map([
    ["loaded", onLoaded],
    ["pageChanged", (event?: { detail?: { newPage?: { name?: string } } }) => {
      const name = event?.detail?.newPage?.name;
      if (name) {
        if (name !== targetPageRef.current) setManualStretch(null);
        setActivePage(name);
      }
    }],
    ["dataSelected", () => setInteractions((count) => count + 1)],
    ["error", () => setError("O Power BI informou um erro ao renderizar o relatório.")],
  ]), [onLoaded]);

  if (!permitted) return <main className="px-6 pt-24 text-sm text-muted-foreground">Você não tem permissão para acessar este relatório.</main>;

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-[#171719] text-[#f1e8d9]">
      <div ref={containerRef} className="absolute inset-0 overflow-hidden bg-[#242326]">
        {config && containerSize.width > 0 && <div
          style={stretched ? {
            width: "100%",
            height: fittedHeight,
            transform: `scaleY(${scaleY})`,
            transformOrigin: "top left",
          } : { width: "100%", height: "100%" }}
        >
          <PowerBIEmbed key={embedVersion} embedConfig={config} getEmbeddedComponent={(component) => { reportRef.current = component as Report; }} eventHandlers={handlers} cssClassName="h-full w-full" />
        </div>}
      </div>
      <div className="pointer-events-none absolute inset-0 z-30">
        <BrandLoadingGate pending={!config && !error} label="Carregando relatório"><></></BrandLoadingGate>
      </div>

      <div className="absolute left-1/2 top-12 z-20 -translate-x-1/2 text-xs">
        <button type="button" aria-expanded={controlsOpen} onClick={() => setControlsOpen((open) => !open)} className="rounded-lg border border-[#ffb03f]/50 bg-[#171719]/95 px-3 py-2 font-medium text-[#f1e8d9] shadow-lg hover:border-[#ffb03f]">
          Exibição · {stretched ? "preencher tela" : "ajustar à largura"}
        </button>
        {controlsOpen && <div className="absolute left-1/2 top-full mt-2 w-[min(90vw,38rem)] -translate-x-1/2 rounded-xl border border-white/15 bg-[#242326] p-3 shadow-2xl">
          <div className="mb-2 font-semibold">{currentPage?.displayName ?? "Relatório Power BI"}</div>
          <p className="mb-3 text-[#c9c1b5]" role="status">{error ?? status}</p>
          <div className="flex flex-wrap gap-2">
            {activePage && <button type="button" onClick={() => reopen(activePage, !stretched)} className="rounded-md border border-[#ffb03f]/60 px-3 py-2 text-[#ffb03f] hover:bg-[#ffb03f]/10">
              {stretched ? "Ajustar à largura" : "Preencher tela"}
            </button>}
            <Link href={`/dashboard/${companyId}`} className="rounded-md border border-white/15 px-3 py-2 hover:border-[#ffb03f]/50">Voltar aos dashboards</Link>
          </div>
          {pages.length > 1 && <div className="mt-3 max-h-40 overflow-y-auto border-t border-white/10 pt-3">
            <div className="flex flex-wrap gap-2">
              {pages.map((page) => (
                <button key={page.name} type="button" onClick={() => void navigate(page.name)} aria-pressed={activePage === page.name} className="rounded-md border border-white/15 px-3 py-2 hover:border-[#ffb03f]/50">
                  {page.displayName}
                </button>
              ))}
            </div>
          </div>}
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[#c9c1b5]" data-testid="responsive-preview-metrics">
            <span>Janela: {containerSize.width} × {containerSize.height} px</span>
            <span>Largura Power BI: {scaleX.toFixed(2)}×</span>
            <span>Ajuste vertical: {scaleY.toFixed(2)}×</span>
            <span>Visuais: {visualCount}</span>
            <span>Seleções: {interactions}</span>
          </div>
        </div>}
      </div>
      {error && <p className="absolute bottom-3 left-3 z-20 rounded-md bg-[#171719] px-3 py-2 text-sm text-red-300" role="alert">{error}</p>}
      <MobileLandscapePrompt />
    </main>
  );
}

export default function ProtectedResponsiveReport() {
  return <ProtectedRoute requireModule="dashboard"><ResponsiveReport /></ProtectedRoute>;
}
