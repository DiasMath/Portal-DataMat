import { validPowerBiRlsRoles } from "@/lib/powerbi-rls";

export type ScannedWorkspace = {
  id?: string;
  reports?: { id?: string; datasetId?: string }[];
  datasets?: { id?: string; roles?: { name?: string }[]; tables?: unknown[]; schemaRetrievalError?: boolean; isEffectiveIdentityRolesRequired?: boolean }[];
};

export type ScannedReportRoles =
  | { status: "found"; roles: string[] }
  | { status: "missing" }
  | { status: "incomplete"; datasetId?: string; rolesRequired?: boolean };

// Só metadados de funções são usados. Nenhuma expressão DAX ou dado do modelo sai do servidor.
export function reportRolesFromScan(workspace: ScannedWorkspace, reportId: string): ScannedReportRoles {
  const report = workspace.reports?.find((item) => item.id?.toLowerCase() === reportId.toLowerCase());
  if (!report) return { status: "missing" };
  if (!report.datasetId) return { status: "incomplete" };
  const dataset = workspace.datasets?.find((item) => item.id?.toLowerCase() === report.datasetId?.toLowerCase());
  if (!dataset || dataset.schemaRetrievalError || (!Array.isArray(dataset.roles) && !Array.isArray(dataset.tables)) ||
    (dataset.isEffectiveIdentityRolesRequired === true && (!Array.isArray(dataset.roles) || dataset.roles.length === 0))) {
    return { status: "incomplete", datasetId: report.datasetId,
      rolesRequired: dataset?.isEffectiveIdentityRolesRequired === true };
  }
  const roles = (dataset.roles ?? []).map((item) => item.name);
  if (!validPowerBiRlsRoles(roles)) return { status: "incomplete", datasetId: report.datasetId,
    rolesRequired: dataset.isEffectiveIdentityRolesRequired === true };
  return { status: "found", roles };
}

type FabricDefinition = { definition?: { parts?: { path?: string; payload?: string }[] } };

export function roleNamesFromFabricDefinition(value: FabricDefinition): string[] | null {
  const parts = value.definition?.parts;
  if (!Array.isArray(parts)) return null;
  if (!parts.some((part) => part.path === "definition/model.tmdl")) return null;
  const roleParts = parts.filter((part) => /^definition\/roles\/[^/]+\.tmdl$/i.test(part.path ?? ""));
  const roles = roleParts.map((part) => {
    if (typeof part.payload !== "string") return null;
    const firstLine = Buffer.from(part.payload, "base64").toString("utf8").split(/\r?\n/, 1)[0].trim();
    const match = /^role\s+(?:'((?:[^']|'')+)'|([^']+))$/i.exec(firstLine);
    return match ? (match[1] ?? match[2]).replace(/''/g, "'").trim() : null;
  });
  return roles.every((role): role is string => typeof role === "string") && validPowerBiRlsRoles(roles)
    ? roles : null;
}
