export type DashboardDisplayMode = "fillViewport" | "fitWidth";
export const DEFAULT_DASHBOARD_DISPLAY_MODE: DashboardDisplayMode = "fitWidth";

export function resolveDashboardDisplayMode(value: unknown): DashboardDisplayMode {
  return value === "fillViewport" ? "fillViewport" : DEFAULT_DASHBOARD_DISPLAY_MODE;
}
