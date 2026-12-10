"use client";

import { useState, useEffect, useRef } from "react";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandLoadingGate } from "@/components/brand/BrandLoadingGate";
import { BrandCardListSkeleton } from "@/components/brand/BrandCardListSkeleton";
import { CompanyCatalogIcon } from "@/components/brand/CompanyCatalogIcon";
import { canSeeCatalogItem, catalogScope } from "@/lib/catalog-access";

export const dynamic = "force-dynamic";

interface Company {
  id: string;
  name: string;
  description?: string;
  logoDataUrl?: string | null;
  active?: boolean;
}

function MasterAdminCompaniesView() {
  const { isMasterAdmin, userData } = useAuth();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchCompanies() {
      try {
        setLoading(true);
        setError(null);

        const response = await fetch("/api/catalog?kind=dashboard", { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json() as { companies: Company[] };
        setCompanies(data.companies);
      } catch (err) {
        console.error("Erro ao carregar empresas:", err);
        setError("Não foi possível carregar a lista de empresas.");
      } finally {
        setLoading(false);
      }
    }

    fetchCompanies();
  }, [isMasterAdmin, userData?.permissions?.canViewDashboardList, userData?.permissions?.allowedDashboards]);

  if (loading) {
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

  const handleLoadingFilled = () => {
    if (!redirectTarget.current || hasInitiatedNav.current) return;
    hasInitiatedNav.current = true;
    router.replace(redirectTarget.current);
  };

  return (
    <BrandLoadingGate pending={redirecting || authLoading} label="Abrindo dashboards" onFilled={handleLoadingFilled}>
      {canViewList ? <MasterAdminCompaniesView /> : (
        <main className="flex min-h-screen items-center justify-center">
          <p className="text-sm text-muted-foreground">
            Você não está associado a nenhuma empresa.
          </p>
        </main>
      )}
    </BrandLoadingGate>
  );
}

export default function ProtectedDashboardPage() {
  return (
    <ProtectedRoute requireModule="dashboard">
      <DashboardPage />
    </ProtectedRoute>
  );
}
