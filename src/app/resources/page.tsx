"use client";

import { BrandCardListSkeleton } from "@/components/brand/BrandCardListSkeleton";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { useAuth } from "@/contexts/AuthContext";
import { catalogScope } from "@/lib/catalog-access";
import { cachedCatalogCompanies, catalogAccessKey, loadCatalogCompanies, loadCatalogItems, type CatalogCompany } from "@/lib/catalog-client-cache";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { CompanyCatalogIcon } from "@/components/brand/CompanyCatalogIcon";

function MasterAdminResourcesView() {
  const { user, userData } = useAuth();
  const accessKey = catalogAccessKey(user?.uid, userData);
  const [companies, setCompanies] = useState<CatalogCompany[]>(() => cachedCatalogCompanies("resource", accessKey) ?? []);
  const [loadedKey, setLoadedKey] = useState(accessKey);
  const [loading, setLoading] = useState(() => !cachedCatalogCompanies("resource", accessKey));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const cached = cachedCatalogCompanies("resource", accessKey);
    setLoadedKey(accessKey);
    setCompanies(cached ?? []);
    setLoading(!cached);
    async function fetchCompanies() {
      try {
        setError(null);
        const data = await loadCatalogCompanies("resource", accessKey);
        if (active) setCompanies(data);
      } catch (err) {
        if (!active) return;
        console.error("Erro ao carregar empresas:", err);
        setError("Não foi possível carregar a lista de empresas.");
      } finally {
        if (active) setLoading(false);
      }
    }

    fetchCompanies();
    return () => { active = false; };
  }, [accessKey]);

  if (loading || loadedKey !== accessKey) {
    return <BrandCardListSkeleton label="Carregando empresas" />;
  }

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <p className="text-red-600">{error}</p>
      </main>
    );
  }

  return (
    <main className="brand-page min-h-screen px-4 pt-24 pb-12 md:px-8 md:pt-28">
      <div className="w-full space-y-8">
        <div className="brand-catalog-heading">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Materiais e ferramentas</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Recursos</h1>
          <p className="mt-2 text-sm text-muted-foreground">Escolha uma empresa para acessar seus recursos.</p>
        </div>
        {companies.length === 0 ? (
          <Card className="shadow-md">
            <CardHeader>
              <CardTitle>Nenhuma empresa cadastrada</CardTitle>
            </CardHeader>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {companies.map((company) => (
              <Link
                key={company.id}
                href={`/resources/${company.id}`}
                className="block"
                onPointerEnter={() => { void loadCatalogItems("resource", company.id, accessKey).catch(() => {}); }}
                onFocus={() => { void loadCatalogItems("resource", company.id, accessKey).catch(() => {}); }}
              >
                <Card className="brand-catalog-card">
                  <CardHeader className="flex flex-row items-center gap-4">
                    <CompanyCatalogIcon logoDataUrl={company.logoDataUrl} />
                    <CardTitle className="min-w-0 flex-1 text-base text-[#f1e8d9]">{company.name}</CardTitle>
                    <ArrowUpRight className="brand-catalog-arrow" aria-hidden="true" />
                  </CardHeader>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}

function ResourcesPage() {
  const { isMasterAdmin, userData, companyId } = useAuth();
  const router = useRouter();

  const canViewList = isMasterAdmin || (userData?.role === "admin" && userData.permissions?.adminCompanyAccess !== "assigned") ||
    userData?.permissions?.canViewResourceList === true;
  const candidateCompanies = [companyId, ...Object.keys(userData?.permissions?.allowedResources ?? {})]
    .filter((id): id is string => Boolean(id));
  const accessibleCompanies = [...new Set(candidateCompanies)]
    .filter((id) => userData && catalogScope(userData, "resource", id) !== null);
  const showCompanyList = canViewList || accessibleCompanies.length > 1;
  const redirectTarget = !showCompanyList && accessibleCompanies.length === 1
    ? `/resources/${encodeURIComponent(accessibleCompanies[0])}` : null;

  useEffect(() => {
    if (redirectTarget) router.replace(redirectTarget);
  }, [router, redirectTarget]);

  if (showCompanyList) return <MasterAdminResourcesView />;
  if (redirectTarget) return <BrandCardListSkeleton label="Abrindo recursos" />;

  return (
    <main className="flex min-h-screen items-center justify-center">
      <p className="text-sm text-muted-foreground">
        Você não tem permissão para visualizar esta página.
      </p>
    </main>
  );
}

export default function ProtectedResourcesPage() {
  return (
    <ProtectedRoute requireModule="resources">
      <ResourcesPage />
    </ProtectedRoute>
  );
}
