import type { CatalogKind } from "@/lib/catalog-access";

export type CatalogCompany = {
  id: string;
  name: string;
  description?: string;
  logoDataUrl?: string | null;
  active?: boolean;
};

export type CatalogItem = {
  id: string;
  name: string;
  description?: string;
  url?: string;
  type?: string;
  active?: boolean;
};

export type CompanyCatalog<T extends CatalogItem = CatalogItem> = {
  company: { id: string; name: string };
  items: T[];
};

const MAX_AGE_MS = 15_000;
const MAX_ENTRIES = 8;
const entries = new Map<string, { companies?: CatalogCompany[]; fetchedAt?: number; pending?: Promise<CatalogCompany[]> }>();
const itemEntries = new Map<string, { data?: CompanyCatalog; fetchedAt?: number; pending?: Promise<CompanyCatalog> }>();
let cacheGeneration = 0;

export function clearCatalogCache() {
  cacheGeneration += 1;
  entries.clear();
  itemEntries.clear();
}

export function catalogAccessKey(uid: string | undefined, profile: {
  role?: string;
  companyId?: string | null;
  authorized?: boolean;
  permissions?: unknown;
} | null | undefined) {
  return JSON.stringify([uid, profile?.role, profile?.companyId, profile?.authorized, profile?.permissions]);
}

function cacheKey(kind: CatalogKind, accessKey: string) {
  return `${kind}:${accessKey}`;
}

export function cachedCatalogCompanies(kind: CatalogKind, accessKey: string) {
  return entries.get(cacheKey(kind, accessKey))?.companies;
}

export async function loadCatalogCompanies(kind: CatalogKind, accessKey: string): Promise<CatalogCompany[]> {
  const key = cacheKey(kind, accessKey);
  const generation = cacheGeneration;
  const entry = entries.get(key);
  if (entry?.companies && entry.fetchedAt && Date.now() - entry.fetchedAt < MAX_AGE_MS) {
    return entry.companies;
  }
  if (entry?.pending) return entry.pending;

  const pending = (async () => {
    const response = await fetch(`/api/catalog?kind=${kind}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json() as { companies: CatalogCompany[] };
    if (generation === cacheGeneration) {
      entries.set(key, { companies: data.companies, fetchedAt: Date.now() });
      while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
    }
    return data.companies;
  })();

  entries.set(key, { ...entry, pending });
  try {
    return await pending;
  } finally {
    const latest = entries.get(key);
    if (generation === cacheGeneration && latest?.pending === pending) entries.set(key, { companies: latest.companies, fetchedAt: latest.fetchedAt });
  }
}

function itemCacheKey(kind: CatalogKind, companyId: string, accessKey: string) {
  return `${kind}:${companyId}:${accessKey}`;
}

export function cachedCatalogItems<T extends CatalogItem>(kind: CatalogKind, companyId: string, accessKey: string): CompanyCatalog<T> | undefined {
  return itemEntries.get(itemCacheKey(kind, companyId, accessKey))?.data as CompanyCatalog<T> | undefined;
}

export async function loadCatalogItems<T extends CatalogItem>(kind: CatalogKind, companyId: string, accessKey: string): Promise<CompanyCatalog<T>> {
  const key = itemCacheKey(kind, companyId, accessKey);
  const generation = cacheGeneration;
  const entry = itemEntries.get(key);
  if (entry?.data && entry.fetchedAt && Date.now() - entry.fetchedAt < MAX_AGE_MS) {
    return entry.data as CompanyCatalog<T>;
  }
  if (entry?.pending) return entry.pending as Promise<CompanyCatalog<T>>;

  const pending = (async () => {
    const response = await fetch(`/api/catalog/${encodeURIComponent(companyId)}?kind=${kind}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json() as CompanyCatalog;
    if (generation === cacheGeneration) {
      itemEntries.set(key, { data, fetchedAt: Date.now() });
      while (itemEntries.size > MAX_ENTRIES) itemEntries.delete(itemEntries.keys().next().value!);
    }
    return data;
  })();

  itemEntries.set(key, { ...entry, pending });
  try {
    return await pending as CompanyCatalog<T>;
  } finally {
    const latest = itemEntries.get(key);
    if (generation === cacheGeneration && latest?.pending === pending) itemEntries.set(key, { data: latest.data, fetchedAt: latest.fetchedAt });
  }
}
