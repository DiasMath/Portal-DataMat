export type DashboardDisplayMode = "fillViewport" | "fitWidth";
export const DEFAULT_DASHBOARD_DISPLAY_MODE: DashboardDisplayMode = "fillViewport";

export function resolveDashboardDisplayMode(value: unknown): DashboardDisplayMode {
  return value === "fitWidth" ? "fitWidth" : DEFAULT_DASHBOARD_DISPLAY_MODE;
}
