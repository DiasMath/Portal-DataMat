export type DashboardDisplayMode = "auto" | "fillViewport" | "fitWidth";

export function resolveDashboardDisplayMode(value: unknown): DashboardDisplayMode {
  return value === "fillViewport" || value === "fitWidth" ? value : "auto";
}
