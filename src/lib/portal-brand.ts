export function isPortalBrandPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/forgot-password" ||
    pathname === "/unauthorized" ||
    /^\/(admin|dashboard|resources|sql-workbench|crm)(\/|$)/.test(pathname)
  );
}
