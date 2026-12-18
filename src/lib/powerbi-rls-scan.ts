import { validPowerBiRlsRoles } from "@/lib/powerbi-rls";

export type ScannedWorkspace = {
  id?: string;
  reports?: { id?: string; datasetId?: string }[];
  datasets?: { id?: string; roles?: { name?: string }[]; tables?: unknown[]; schemaRetrievalError?: boolean }[];
};

export type ScannedReportRoles =
  | { status: "found"; roles: string[] }
  | { status: "missing" | "incomplete" };

// Só metadados de funções são usados. Nenhuma expressão DAX ou dado do modelo sai do servidor.
export function reportRolesFromScan(workspace: ScannedWorkspace, reportId: string): ScannedReportRoles {
  const report = workspace.reports?.find((item) => item.id?.toLowerCase() === reportId.toLowerCase());
  if (!report) return { status: "missing" };
  if (!report.datasetId) return { status: "incomplete" };
  const dataset = workspace.datasets?.find((item) => item.id?.toLowerCase() === report.datasetId?.toLowerCase());
  if (!dataset || dataset.schemaRetrievalError || (!Array.isArray(dataset.roles) && !Array.isArray(dataset.tables))) {
    return { status: "incomplete" };
  }
  const roles = (dataset.roles ?? []).map((item) => item.name);
  if (!validPowerBiRlsRoles(roles)) return { status: "incomplete" };
  return { status: "found", roles };
}
