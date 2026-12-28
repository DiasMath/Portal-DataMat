export type PortalModule = "admin" | "dashboard" | "resources" | "pipelines" | "sql-workbench" | "studio" | "crm";

export type PortalAccessUser = {
  role?: "user" | "admin" | "master_admin";
  companyId?: string;
  permissions?: {
    canViewDashboardList?: boolean;
    canViewResourceList?: boolean;
    allowedDashboards?: Record<string, "all" | string[]>;
    allowedResources?: Record<string, "all" | string[]>;
    canAccessCrm?: boolean;
  };
};

function hasAssignments(assignments?: Record<string, "all" | string[]>): boolean {
  return !!assignments && Object.values(assignments).some(
    (access) => access === "all" || (Array.isArray(access) && access.length > 0),
  );
}

export function canAccessPortalModule(user: PortalAccessUser | null | undefined, module: PortalModule): boolean {
  if (!user) return false;
  if (user.role === "master_admin") return true;

  const permissions = user.permissions;
  switch (module) {
    case "admin":
      return user.role === "admin";
    case "dashboard":
      return !!(permissions?.canViewDashboardList || user.companyId || hasAssignments(permissions?.allowedDashboards));
    case "resources":
      return !!(permissions?.canViewResourceList || user.companyId || hasAssignments(permissions?.allowedResources));
    case "crm":
      return permissions?.canAccessCrm === true;
    case "sql-workbench":
    case "pipelines":
    case "studio":
      // As APIs desses módulos exigem master_admin.
      return false;
  }
}
