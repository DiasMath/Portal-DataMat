export type CatalogKind = "dashboard" | "resource";

type Grants = Record<string, "all" | string[]>;

export type CatalogUser = {
  role?: string;
  companyId?: string | null;
  defaultDashboardId?: string | null;
  permissions?: {
    canViewDashboardList?: boolean;
    canViewResourceList?: boolean;
    allowedDashboards?: Grants;
    allowedResources?: Grants;
  };
};

/** Escopo efetivo de um usuário para uma empresa. A flag global só vale com a lista vazia. */
export function catalogScope(user: CatalogUser, kind: CatalogKind, companyId: string): "all" | string[] | null {
  if (user.role === "master_admin" || user.role === "admin") return "all";
  const permissions = user.permissions;
  const grants = kind === "dashboard" ? permissions?.allowedDashboards : permissions?.allowedResources;
  const globalFlag = kind === "dashboard" ? permissions?.canViewDashboardList : permissions?.canViewResourceList;
  if (globalFlag === true && Object.keys(grants ?? {}).length === 0) return "all";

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
