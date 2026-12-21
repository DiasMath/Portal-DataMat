import { resolvePowerBiRlsRole } from "./powerbi-rls";

export const DYNAMIC_RLS_ROLE = "PortalAcesso";
const DASHBOARD_ID = /^[A-Za-z0-9_-]{1,128}$/;
const FILTER_VALUE = /^[^|:,\r\n\u0000-\u001f]{1,80}$/u;

export type DynamicRlsFilters = { turnos: string[]; unidades: string[] };
export type DynamicRlsAssignments = Record<string, DynamicRlsFilters>;

function validValues(values: unknown): values is string[] {
  return Array.isArray(values) && values.length > 0 && values.length <= 20 &&
    values.every((value) => typeof value === "string" && FILTER_VALUE.test(value) && value.trim() === value) &&
    new Set(values).size === values.length && (!values.includes("*") || values.length === 1);
}

export function validDynamicRlsFilters(value: unknown): value is DynamicRlsFilters {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const filters = value as Record<string, unknown>;
  return Object.keys(filters).length === 2 && validValues(filters.turnos) && validValues(filters.unidades);
}

export function validDynamicRlsAssignments(value: unknown): value is DynamicRlsAssignments {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    Object.keys(value).length <= 200 &&
    Object.entries(value).every(([id, filters]) => DASHBOARD_ID.test(id) &&
      !["__proto__", "constructor", "prototype"].includes(id) && validDynamicRlsFilters(filters));
}

export function encodeDynamicRlsFilters(filters: DynamicRlsFilters): string | null {
  if (!validDynamicRlsFilters(filters)) return null;
  const customData = `|${filters.turnos.map((value) => `T:${value}|`).join("")}${filters.unidades.map((value) => `U:${value}|`).join("")}`;
  return customData.length <= 1024 ? customData : null;
}

export function buildDynamicRlsAssignments(
  dashboards: { id: string; name: string; rlsMode?: string }[],
  selectedRoles: Record<string, string> | undefined,
  existingAssignments: DynamicRlsAssignments | undefined,
  drafts: Record<string, { turnos: string; unidades: string }>,
): DynamicRlsAssignments {
  const assignments = { ...existingAssignments };
  for (const dashboard of dashboards) {
    const usesDynamic = dashboard.rlsMode === "dynamic" || selectedRoles?.[dashboard.id] === DYNAMIC_RLS_ROLE;
    if (!usesDynamic) {
      delete assignments[dashboard.id];
      continue;
    }
    const draft = drafts[dashboard.id];
    if (!draft) {
      if (dashboard.rlsMode !== "dynamic" && !assignments[dashboard.id]) {
        throw new Error(`Preencha Turnos e CDs de ${dashboard.name} para usar PortalAcesso.`);
      }
      continue;
    }
    const turnos = draft.turnos.split(",").map((value) => value.trim()).filter(Boolean);
    const unidades = draft.unidades.split(",").map((value) => value.trim()).filter(Boolean);
    if (!turnos.length && !unidades.length) {
      delete assignments[dashboard.id];
      if (dashboard.rlsMode !== "dynamic") {
        throw new Error(`Preencha Turnos e CDs de ${dashboard.name} para usar PortalAcesso.`);
      }
      continue;
    }
    const filters = { turnos, unidades };
    if (!validDynamicRlsFilters(filters)) {
      throw new Error(`Confira os Turnos e CDs de ${dashboard.name}. Preencha ambos, sem valores repetidos; use * para todos.`);
    }
    assignments[dashboard.id] = filters;
  }
  if (!validDynamicRlsAssignments(assignments)) throw new Error("Filtros de dados inválidos.");
  return assignments;
}

export type ResolvedRlsAccess = { role: string; customData?: string } | null | undefined;

// null = relatório público no modelo; undefined = configuração inválida ou usuário sem acesso.
export function resolvePowerBiRlsAccess(
  mode: unknown,
  configuredRoles: unknown,
  roleAssignments: unknown,
  dynamicAssignments: unknown,
  dashboardId: string,
): ResolvedRlsAccess {
  if (mode === "dynamic") {
    if (!validDynamicRlsAssignments(dynamicAssignments)) return undefined;
    const customData = encodeDynamicRlsFilters(dynamicAssignments[dashboardId]);
    return customData ? { role: DYNAMIC_RLS_ROLE, customData } : undefined;
  }
  if (mode !== undefined && mode !== "static" && mode !== "none") return undefined;
  if (mode === "none") return null;
  if (mode === "static" && (!Array.isArray(configuredRoles) || configuredRoles.length === 0)) return undefined;
  const role = resolvePowerBiRlsRole(configuredRoles, roleAssignments, dashboardId);
  if (role === null || role === undefined) return role;
  if (role === DYNAMIC_RLS_ROLE) {
    if (!validDynamicRlsAssignments(dynamicAssignments)) return undefined;
    const customData = encodeDynamicRlsFilters(dynamicAssignments[dashboardId]);
    return customData ? { role, customData } : undefined;
  }
  return { role };
}
