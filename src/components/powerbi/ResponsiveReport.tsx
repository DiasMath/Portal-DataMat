"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamicImport from "next/dynamic";
import { useParams } from "next/navigation";
import type { Embed, IEmbedConfiguration, Report } from "powerbi-client";
import { LayoutType, TokenType } from "powerbi-models";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { useAuth } from "@/contexts/AuthContext";
import { canSeeCatalogItem } from "@/lib/catalog-access";
import { BrandLoading } from "@/components/brand/BrandLoading";
import { MobileLandscapePrompt } from "@/components/powerbi/MobileLandscapePrompt";
import { DEFAULT_DASHBOARD_DISPLAY_MODE, type DashboardDisplayMode } from "@/lib/powerbi-display-mode";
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
const COLLAPSED_FILTER_WIDTH = 36;
const EVALUATION_STRIP_HEIGHT = 40;
const DEFAULT_PAGE_WIDTH = 1600;
const DEFAULT_PAGE_HEIGHT = 900;

function ResponsiveReport() {
  const { userData } = useAuth();
  const { companyId, dashboardId } = useParams<{ companyId: string; dashboardId: string }>();
  const permitted = Boolean(userData && canSeeCatalogItem(userData, "dashboard", companyId, dashboardId));
  // The React wrapper bootstraps the Power BI iframe while embed-info is fetched.
  const [config, setConfig] = useState<IEmbedConfiguration>({ type: "report", tokenType: TokenType.Embed });
  const [error, setError] = useState<string>();
  const [ready, setReady] = useState(false);
  const [firstRendered, setFirstRendered] = useState(false);
  const [pages, setPages] = useState<ReportPage[]>([]);
  const [activePage, setActivePage] = useState<string>();
  const [displayMode, setDisplayMode] = useState<DashboardDisplayMode>(DEFAULT_DASHBOARD_DISPLAY_MODE);
  const [frameColor, setFrameColor] = useState(DEFAULT_FRAME_COLOR);
  const [frameWidth, setFrameWidth] = useState(DEFAULT_FRAME_WIDTH);
  const [reportArea, setReportArea] = useState({ width: 0, height: 0 });
  const [diagnostics, setDiagnostics] = useState<{ serverTiming?: string; firstRenderedMs?: number }>({});
  const reportAreaRef = useRef<HTMLDivElement>(null);
  const reportRef = useRef<Report | null>(null);
  const timingsRef = useRef({ started: 0, embedInfo: 0, loaded: 0, rendered: false });
  const currentPage = pages.find((page) => page.name === activePage);
  const regularPage = Boolean(currentPage?.width && currentPage.height && currentPage.height / currentPage.width <= MAX_FILL_HEIGHT_TO_WIDTH);
  const sourceWidth = currentPage?.width || DEFAULT_PAGE_WIDTH;
  const sourceHeight = currentPage?.height || DEFAULT_PAGE_HEIGHT;
  const fittedHeight = Math.max(0, reportArea.width - COLLAPSED_FILTER_WIDTH) * sourceHeight / sourceWidth + EVALUATION_STRIP_HEIGHT;
  const scaleY = fittedHeight > 0 ? reportArea.height / fittedHeight : 1;
  const stretched = displayMode === "fillViewport" && regularPage && reportArea.height > 0;

  useEffect(() => {
    const element = reportAreaRef.current;
    if (!element) return;
    const measure = () => setReportArea({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [config]);

  useEffect(() => {
    if (!permitted) return;
    let cancelled = false;
    const controller = new AbortController();
    setError(undefined);
    setReady(false);
    setFirstRendered(false);
    setDiagnostics({});
    (async () => {
      try {
        timingsRef.current = { started: performance.now(), embedInfo: 0, loaded: 0, rendered: false };
        const measurePerformance = new URLSearchParams(window.location.search).get("perf") === "1";
        const endpoint = `/api/powerbi/get-embed-info/${encodeURIComponent(companyId)}/${encodeURIComponent(dashboardId)}`;
        const response = await fetch(`${endpoint}${measurePerformance ? "?perf=1" : ""}`, {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(55_000)]),
        });
        if (response.status === 504) throw new Error("O Power BI demorou demais para responder. Tente abrir o relatório novamente.");
        if (!response.ok) throw new Error(`Não foi possível abrir o relatório (HTTP ${response.status}).`);
        if (cancelled) return;
        if (measurePerformance) {
          const serverTiming = response.headers.get("Server-Timing") ?? undefined;
          console.info("[Power BI server timing] " + serverTiming);
          setDiagnostics({ serverTiming });
        }
        const data = await response.json() as EmbedInfo;
        if (cancelled) return;
        timingsRef.current.embedInfo = performance.now();
        setDisplayMode(data.displayMode);
        setFrameColor(resolveFrameColor(data.frameColor));
        setFrameWidth(resolveFrameWidth(data.frameWidth));
        setConfig({
          type: "report",
          tokenType: TokenType.Embed,
          accessToken: data.accessToken,
          embedUrl: data.embedUrl,
          id: data.embedReportId,
          pageView: "fitToWidth",
          settings: {
            layoutType: LayoutType.Master,
            panes: { pageNavigation: { visible: false }, filters: { visible: true, expanded: false } },
            bars: { actionBar: { visible: false }, statusBar: { visible: false } },
          },
        });
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error && cause.name === "TimeoutError"
          ? "O relatório demorou demais para abrir. Tente novamente."
          : cause instanceof Error ? cause.message : "Falha ao carregar relatório.");
      }
    })();
    return () => { cancelled = true; controller.abort(); };
  }, [companyId, dashboardId, permitted]);

  useEffect(() => {
    if (!ready || firstRendered || error) return;
    // Some cached reports do not emit a fresh rendered event. Avoid a permanent overlay.
    const fallback = window.setTimeout(() => setFirstRendered(true), 4_000);
    return () => window.clearTimeout(fallback);
  }, [ready, firstRendered, error]);

  const onLoaded = useCallback(async (_event?: unknown, embedded?: Embed) => {
    timingsRef.current.loaded = performance.now();
    const report = (embedded ?? reportRef.current) as Report | null;
    if (!report) return;
    reportRef.current = report;
    try {
      const [available, publishedPage] = await Promise.all([report.getPages(), report.getActivePage()]);
      setPages(available.map((page) => ({
        name: page.name,
        width: page.defaultSize?.width || 0,
        height: page.defaultSize?.height || 0,
      })));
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
    ["rendered", () => {
      const timings = timingsRef.current;
      if (timings.rendered || !timings.started) return;
      timings.rendered = true;
      setFirstRendered(true);
      if (new URLSearchParams(window.location.search).get("perf") === "1") {
        setDiagnostics((current) => ({ ...current, firstRenderedMs: Math.round(performance.now() - timings.started) }));
        console.info("[Power BI performance] " + JSON.stringify({
          embedInfoMs: Math.round(timings.embedInfo - timings.started),
          loadedMs: timings.loaded ? Math.round(timings.loaded - timings.started) : null,
          firstRenderedMs: Math.round(performance.now() - timings.started),
        }));
      }
    }],
    ["error", () => setError("O Power BI informou um erro ao renderizar o relatório.")],
  ]), [onLoaded]);

  if (!permitted) return <main className="px-6 pt-24 text-sm text-muted-foreground">Você não tem permissão para acessar este relatório.</main>;

  return (
    <main
      className="relative h-dvh w-full overflow-hidden bg-[#171719] text-[#f1e8d9]"
      data-perf-server-timing={diagnostics.serverTiming}
      data-perf-first-rendered-ms={diagnostics.firstRenderedMs}
    >
      <div className="absolute inset-0 flex overflow-hidden" style={{ backgroundColor: frameColor }}>
        <div aria-hidden="true" className="shrink-0" style={{ width: frameWidth }} />
        <div ref={reportAreaRef} className="relative min-w-0 flex-1">
          {config && <div style={stretched ? {
            width: "100%",
            height: fittedHeight,
            transform: `scaleY(${scaleY})`,
            transformOrigin: "top left",
          } : { width: "100%", height: "100%" }}>
            <PowerBIEmbed embedConfig={config} getEmbeddedComponent={(component) => { reportRef.current = component as Report; }} eventHandlers={handlers} cssClassName="h-full w-full" />
          </div>}
        </div>
        <div aria-hidden="true" className="shrink-0" style={{ width: frameWidth }} />
      </div>
      {!firstRendered && !error && (
        <div className="pointer-events-none absolute inset-0 z-30">
          <BrandLoading label="Carregando relatório" />
        </div>
      )}
      {error && <p className="absolute bottom-3 left-3 z-20 rounded-md bg-[#171719] px-3 py-2 text-sm text-red-300" role="alert">{error}</p>}
      <MobileLandscapePrompt />
    </main>
  );
}

export default function ProtectedResponsiveReport() {
  return <ProtectedRoute requireModule="dashboard"><ResponsiveReport /></ProtectedRoute>;
}
