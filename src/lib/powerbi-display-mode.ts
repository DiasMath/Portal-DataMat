export type DashboardDisplayMode = "fillViewport" | "fitWidth";

export function resolveDashboardDisplayMode(value: unknown): DashboardDisplayMode {
  return value === "fitWidth" ? "fitWidth" : "fillViewport";
}
