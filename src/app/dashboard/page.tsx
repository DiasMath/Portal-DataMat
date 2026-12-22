"use client";

import { useState, useEffect, useRef } from "react";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandCardListSkeleton } from "@/components/brand/BrandCardListSkeleton";
import { CompanyCatalogIcon } from "@/components/brand/CompanyCatalogIcon";
import { canSeeCatalogItem, catalogScope } from "@/lib/catalog-access";
import { cachedCatalogCompanies, catalogAccessKey, loadCatalogCompanies, loadCatalogItems, type CatalogCompany } from "@/lib/catalog-client-cache";

export const dynamic = "force-dynamic";

function MasterAdminCompaniesView() {
  const { user, userData } = useAuth();
  const accessKey = catalogAccessKey(user?.uid, userData);
  const [companies, setCompanies] = useState<CatalogCompany[]>(() => cachedCatalogCompanies("dashboard", accessKey) ?? []);
  const [loadedKey, setLoadedKey] = useState(accessKey);
  const [loading, setLoading] = useState(() => !cachedCatalogCompanies("dashboard", accessKey));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const cached = cachedCatalogCompanies("dashboard", accessKey);
    setLoadedKey(accessKey);
    setCompanies(cached ?? []);
    setLoading(!cached);
    async function fetchCompanies() {
      try {
        setError(null);
        const data = await loadCatalogCompanies("dashboard", accessKey);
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
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Explorar dados</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Dashboards</h1>
          <p className="mt-2 text-sm text-muted-foreground">Escolha uma empresa para visualizar seus relatórios.</p>
        </div>
        {companies.length === 0 ? (
          <Card className="shadow-md">
            <CardHeader>
              <CardTitle>Nenhuma empresa disponível</CardTitle>
            </CardHeader>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {companies.map((company) => (
              <Link
                key={company.id}
                href={`/dashboard/${company.id}`}
                className="block"
                onPointerEnter={() => { void loadCatalogItems("dashboard", company.id, accessKey).catch(() => {}); }}
                onFocus={() => { void loadCatalogItems("dashboard", company.id, accessKey).catch(() => {}); }}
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

function DashboardPage() {
  const { isMasterAdmin, userData, companyId, loading: authLoading } = useAuth();
  const router = useRouter();
  const [redirecting, setRedirecting] = useState(true);

  const canViewList = isMasterAdmin || (userData?.role === "admin" && userData.permissions?.adminCompanyAccess !== "assigned") ||
    userData?.permissions?.canViewDashboardList === true ||
    Object.keys(userData?.permissions?.allowedDashboards ?? {}).length > 0;
  const hasInitiatedNav = useRef(false);
  const redirectTarget = useRef<string | null>(null);

  // Redirect unificado — evita chamar router.replace/push durante render
  useEffect(() => {
    // Impede re-execução do effect após router.replace() (React strict mode / HMR)
    if (hasInitiatedNav.current) return;
    if (authLoading || !userData) return;
    redirectTarget.current = null;

    const hasRedirectedThisSession = sessionStorage.getItem('dashboardRedirected');

    // Prioridade 1: Se tem defaultDashboardId, redirecionar para ele no primeiro acesso
    if (userData.defaultDashboardId && companyId && !hasRedirectedThisSession &&
      canSeeCatalogItem(userData, "dashboard", companyId, userData.defaultDashboardId)) {
      sessionStorage.setItem('dashboardRedirected', 'true');
      redirectTarget.current = `/dashboard/${companyId}/${userData.defaultDashboardId}`;
      return;
    }

    // Prioridade 2: Se não pode ver lista e tem companyId, redirecionar para a empresa
    if (!canViewList && companyId) {
      redirectTarget.current = `/dashboard/${companyId}`;
      return;
    }

    // Prioridade 3: Se pode ver lista com exatamente 1 empresa permitida, redirecionar
    if (canViewList && userData.role !== "master_admin" &&
      !(userData.role === "admin" && userData.permissions?.adminCompanyAccess !== "assigned")) {
      const accessibleCompanies = [...new Set([companyId, ...Object.keys(userData.permissions?.allowedDashboards ?? {})]
        .filter((id): id is string => !!id))]
        .filter((id) => catalogScope(userData, "dashboard", id) !== null);
      if (accessibleCompanies.length === 1) {
        redirectTarget.current = `/dashboard/${accessibleCompanies[0]}`;
        return;
      }
    }

    const timer = window.setTimeout(() => setRedirecting(false), 0);
    return () => window.clearTimeout(timer);
  }, [userData, companyId, authLoading, canViewList]);

  useEffect(() => {
    if (!redirectTarget.current || hasInitiatedNav.current) return;
    hasInitiatedNav.current = true;
    router.replace(redirectTarget.current);
  }, [router, authLoading, userData, companyId, canViewList]);

  if (redirecting || authLoading) {
    return <BrandCardListSkeleton label="Abrindo dashboards" />;
  }

  return (
    <>
      {canViewList ? <MasterAdminCompaniesView /> : (
        <main className="flex min-h-screen items-center justify-center">
          <p className="text-sm text-muted-foreground">
            Você não está associado a nenhuma empresa.
          </p>
        </main>
      )}
    </>
  );
}

export default function ProtectedDashboardPage() {
  return (
    <ProtectedRoute requireModule="dashboard">
      <DashboardPage />
    </ProtectedRoute>
  );
}
