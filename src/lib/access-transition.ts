export const ACCESS_GRACE_MS = 10_000;

type AccessProfile = Record<string, unknown>;

function isRecord(value: unknown): value is AccessProfile {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function accessFields(profile: unknown): AccessProfile {
  const value = isRecord(profile) ? profile : {};
  return {
    role: typeof value.role === 'string' ? value.role : 'user',
    authorized: value.authorized === true,
    companyId: typeof value.companyId === 'string' ? value.companyId : null,
    defaultDashboardId: typeof value.defaultDashboardId === 'string' ? value.defaultDashboardId : null,
    permissions: isRecord(value.permissions) ? value.permissions : {},
  };
}

export function accessSignature(profile: unknown): string {
  const sorted = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sorted);
    if (isRecord(value)) {
      return Object.fromEntries(Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, sorted(entry)]));
    }
    return value;
  };
  return JSON.stringify(sorted(accessFields(profile)));
}

export function pendingAccess(profile: unknown, now = Date.now()): { previous: AccessProfile; effectiveAt: number } | null {
  if (!isRecord(profile) || !isRecord(profile.accessTransition)) return null;
  const transition = profile.accessTransition;
  const timestamp = transition.effectiveAt;
  const effectiveAt = isRecord(timestamp) && typeof timestamp.toMillis === 'function'
    ? Number(timestamp.toMillis()) : null;
  if (!isRecord(transition.previous) || effectiveAt === null || !Number.isFinite(effectiveAt) || effectiveAt <= now) {
    return null;
  }
  return { previous: transition.previous, effectiveAt };
}

export function effectiveAccessProfile<T extends object>(profile: T, now = Date.now()): T {
  const pending = pendingAccess(profile, now);
  return pending ? { ...profile, ...accessFields(pending.previous) } as T : profile;
}
