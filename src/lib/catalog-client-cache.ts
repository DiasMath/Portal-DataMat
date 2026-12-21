import type { CatalogKind } from "@/lib/catalog-access";

export type CatalogCompany = {
  id: string;
  name: string;
  description?: string;
  logoDataUrl?: string | null;
  active?: boolean;
};

const MAX_AGE_MS = 15_000;
const MAX_ENTRIES = 8;
const entries = new Map<string, { companies?: CatalogCompany[]; fetchedAt?: number; pending?: Promise<CatalogCompany[]> }>();

function cacheKey(kind: CatalogKind, accessKey: string) {
  return `${kind}:${accessKey}`;
}

export function cachedCatalogCompanies(kind: CatalogKind, accessKey: string) {
  return entries.get(cacheKey(kind, accessKey))?.companies;
}

export async function loadCatalogCompanies(kind: CatalogKind, accessKey: string): Promise<CatalogCompany[]> {
  const key = cacheKey(kind, accessKey);
  const entry = entries.get(key);
  if (entry?.companies && entry.fetchedAt && Date.now() - entry.fetchedAt < MAX_AGE_MS) {
    return entry.companies;
  }
  if (entry?.pending) return entry.pending;

  const pending = (async () => {
    const response = await fetch(`/api/catalog?kind=${kind}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json() as { companies: CatalogCompany[] };
    entries.set(key, { companies: data.companies, fetchedAt: Date.now() });
    while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
    return data.companies;
  })();

  entries.set(key, { ...entry, pending });
  try {
    return await pending;
  } finally {
    const latest = entries.get(key);
    if (latest?.pending === pending) entries.set(key, { companies: latest.companies, fetchedAt: latest.fetchedAt });
  }
}
