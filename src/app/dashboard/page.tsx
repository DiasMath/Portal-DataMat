"use client";

import { useState, useEffect, useRef } from "react";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { useAuth } from "@/contexts/AuthContext";
import { collection, getDocs, orderBy, query } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Building2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandLoadingGate } from "@/components/brand/BrandLoadingGate";
import { BrandCardListSkeleton } from "@/components/brand/BrandCardListSkeleton";

export const dynamic = "force-dynamic";

interface Company {
  id: string;
  name: string;
  description?: string;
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

        const q = query(collection(db, "companies"), orderBy("name", "asc"));
        const snapshot = await getDocs(q);
        let data: Company[] = snapshot.docs.map((doc) => {
          const d = doc.data() as Partial<Company>;
          return {
            id: doc.id,
            name: d.name ?? doc.id,
            description: d.description,
            active: d.active ?? true,
          };
        }).filter(c => c.active !== false);

        // Filtrar empresas: masterAdmin vê tudo; canViewDashboardList=true vê tudo;
        // canViewDashboardList=false com allowedDashboards filtra por empresas permitidas
        if (!isMasterAdmin && userData?.permissions?.canViewDashboardList === false && userData?.permissions?.allowedDashboards) {
          const allowedCompanies = Object.keys(userData.permissions.allowedDashboards);
          if (allowedCompanies.length > 0) {
            data = data.filter(company => allowedCompanies.includes(company.id));
          }
        }

        setCompanies(data);
      } catch (err) {
        console.error("Erro ao carregar empresas:", err);
        setError("Não foi possível carregar a lista de empresas.");
      } finally {
        setLoading(false);
      }
    }

    fetchCompanies();
  }, [isMasterAdmin]);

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
    <main className="brand-page min-h-screen px-4 pt-20 pb-10 md:px-8">
      <div className="mx-auto max-w-6xl space-y-8">
        <div className="border-l-2 border-primary pl-5">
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
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {companies.map((company) => (
              <Link
                key={company.id}
                href={`/dashboard/${company.id}`}
                className="block"
              >
                <Card className="hover:shadow-lg hover:border-primary cursor-pointer transition-all">
                  <CardHeader className="flex items-center gap-3">
                    <span className="rounded-full bg-primary/10 p-2">
                      <Building2 className="h-4 w-4 text-primary" />
                    </span>
                    <CardTitle className="text-base">{company.name}</CardTitle>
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

  const canViewList = isMasterAdmin || userData?.permissions?.canViewDashboardList;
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
    if (userData.defaultDashboardId && companyId && !hasRedirectedThisSession) {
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
    if (canViewList && userData.permissions?.allowedDashboards) {
      const allowedCompanies = Object.keys(userData.permissions.allowedDashboards);
      if (allowedCompanies.length === 1) {
        redirectTarget.current = `/dashboard/${allowedCompanies[0]}`;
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
    <ProtectedRoute>
      <DashboardPage />
    </ProtectedRoute>
  );
}
