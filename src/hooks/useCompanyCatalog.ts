"use client";

import { useEffect, useState } from "react";
import type { CatalogKind } from "@/lib/catalog-access";
import { cachedCatalogItems, loadCatalogItems, type CatalogItem, type CompanyCatalog } from "@/lib/catalog-client-cache";

export function useCompanyCatalog<T extends CatalogItem>(kind: CatalogKind, companyId: string | undefined, accessKey: string, enabled: boolean) {
  const key = `${kind}:${companyId ?? ""}:${accessKey}`;
  const [data, setData] = useState<CompanyCatalog<T> | undefined>(() =>
    companyId ? cachedCatalogItems<T>(kind, companyId, accessKey) : undefined,
  );
  const [loadedKey, setLoadedKey] = useState(key);
  const [loading, setLoading] = useState(() => !data);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !companyId) return;
    let active = true;
    const cached = cachedCatalogItems<T>(kind, companyId, accessKey);
    setLoadedKey(key);
    setData(cached);
    setLoading(!cached);
    setError(null);

    loadCatalogItems<T>(kind, companyId, accessKey)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((cause) => {
        if (!active) return;
        console.error("Erro ao carregar itens do catálogo:", cause);
        setError("Não foi possível carregar os itens desta empresa.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [kind, companyId, accessKey, enabled, key]);

  return { data: loadedKey === key ? data : undefined, loading: loading || loadedKey !== key, error };
}
