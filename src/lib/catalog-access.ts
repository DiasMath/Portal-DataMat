export type CatalogKind = "dashboard" | "resource";

type Grants = Record<string, "all" | string[]>;

export type CatalogUser = {
  role?: string;
  companyId?: string | null;
  defaultDashboardId?: string | null;
  permissions?: {
    adminCompanyAccess?: "all" | "assigned";
    canViewDashboardList?: boolean;
    canViewResourceList?: boolean;
    allowedDashboards?: Grants;
    allowedResources?: Grants;
    powerBiRlsRoles?: Record<string, string>;
    powerBiDynamicFilters?: Record<string, { turnos: string[]; unidades: string[] }>;
  };
};

/** Escopo efetivo de um usuário para uma empresa. A flag global só vale com a lista vazia. */
export function catalogScope(user: CatalogUser, kind: CatalogKind, companyId: string): "all" | string[] | null {
  if (user.role === "master_admin" || (user.role === "admin" && user.permissions?.adminCompanyAccess !== "assigned")) return "all";
  const permissions = user.permissions;
  const grants = kind === "dashboard" ? permissions?.allowedDashboards : permissions?.allowedResources;
  const globalFlag = kind === "dashboard" ? permissions?.canViewDashboardList : permissions?.canViewResourceList;
  if (globalFlag === true && Object.keys(grants ?? {}).length === 0 && user.role !== "admin") return "all";

  const assigned = grants?.[companyId];
  if (assigned === "all") return "all";
  if (Array.isArray(assigned)) return assigned.length ? assigned : null;

  if (user.companyId === companyId) {
    return kind === "dashboard" && user.defaultDashboardId ? [user.defaultDashboardId] : "all";
  }
  return null;
}

export function canSeeCatalogItem(user: CatalogUser, kind: CatalogKind, companyId: string, itemId: string): boolean {
  const scope = catalogScope(user, kind, companyId);
  return scope === "all" || (Array.isArray(scope) && scope.includes(itemId));
}

export function canMutateCatalogItem(
  user: CatalogUser, kind: CatalogKind, operation: "POST" | "PATCH" | "DELETE",
  itemId: string, originalCompanyId: string | null, targetCompanyId: string | null,
): boolean {
  if (operation === "POST") return targetCompanyId !== null && catalogScope(user, kind, targetCompanyId) === "all";
  if (!originalCompanyId || !canSeeCatalogItem(user, kind, originalCompanyId, itemId)) return false;
  if (operation === "DELETE" || targetCompanyId === originalCompanyId) return true;
  return targetCompanyId !== null && catalogScope(user, kind, targetCompanyId) === "all";
}
