const ROLE_NAME = /^[\p{L}\p{N}_ .-]{1,80}$/u;

export function validPowerBiRlsRoles(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 100 &&
    value.every((role) => typeof role === "string" && ROLE_NAME.test(role) && role.trim() === role) &&
    new Set(value).size === value.length;
}

export function validPowerBiRlsAssignments(value: unknown): value is Record<string, string> {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    Object.keys(value).length <= 200 &&
    Object.entries(value).every(([dashboardId, role]) =>
      /^[A-Za-z0-9_-]{1,128}$/.test(dashboardId) && typeof role === "string" &&
      ROLE_NAME.test(role) && role.trim() === role
    );
}

// null = RLS desligada; undefined = configuração ou concessão inválida (negar acesso).
export function resolvePowerBiRlsRole(
  configuredRoles: unknown,
  assignments: unknown,
  dashboardId: string,
): string | null | undefined {
  if (configuredRoles === undefined || (Array.isArray(configuredRoles) && configuredRoles.length === 0)) return null;
  if (!validPowerBiRlsRoles(configuredRoles) || !validPowerBiRlsAssignments(assignments)) return undefined;
  const role = assignments[dashboardId];
  return configuredRoles.includes(role) ? role : undefined;
}
