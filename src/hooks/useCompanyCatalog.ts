"use client";

import { useEffect, useState } from "react";
import type { CatalogKind } from "@/lib/catalog-access";
import { cachedCatalogItems, loadCatalogItems, type CatalogItem, type CompanyCatalog } from "@/lib/catalog-client-cache";

export function useCompanyCatalog<T extends CatalogItem>(kind: CatalogKind, companyId: string | undefined, accessKey: string, enabled: boolean) {
  const key = `${kind}:${companyId ?? ""}:${accessKey}`;
  const [result, setResult] = useState<{ key: string; data?: CompanyCatalog<T>; error?: string }>();
  const cached = companyId ? cachedCatalogItems<T>(kind, companyId, accessKey) : undefined;
  const current = result?.key === key ? result : undefined;
  const data = current?.data ?? cached;
  const error = current?.error ?? null;

  useEffect(() => {
    if (!enabled || !companyId) return;
    let active = true;

    loadCatalogItems<T>(kind, companyId, accessKey)
      .then((result) => {
        if (active) setResult({ key, data: result });
      })
      .catch((cause) => {
        if (!active) return;
        console.error("Erro ao carregar itens do catálogo:", cause);
        setResult({ key, error: "Não foi possível carregar os itens desta empresa." });
      });
    return () => { active = false; };
  }, [kind, companyId, accessKey, enabled, key]);

  return { data, loading: !data && !error, error };
}
