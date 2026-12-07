"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { BarChart3, ArrowLeft, ArrowUpRight } from "lucide-react";
import { BrandCardListSkeleton } from "@/components/brand/BrandCardListSkeleton";
import Link from "next/link";

interface Company {
  id: string;
  name: string;
}

interface Dashboard {
  id: string;
  name: string;
  description?: string;
}

function CompanyDashboardsPage() {
  const { isMasterAdmin, userData } = useAuth();
  const params = useParams<{ companyId: string }>();
  
  // Master admin tem acesso total
  // Se tem canViewDashboardList, pode ver todos os dashboards permitidos
  // Se não tem canViewList mas tem companyId, pode ver dashboards da empresa dele por padrão
  const canViewList = isMasterAdmin || userData?.permissions?.canViewDashboardList;
  
  // Verifica se tem permissão para esta empresa específica
  const userCompanyId = userData?.companyId;
  const isOwnCompany = userCompanyId === params?.companyId;
  const companyAccess = isMasterAdmin 
    ? "all" 
    : userData?.permissions?.allowedDashboards?.[params?.companyId ?? ""];
  const router = useRouter();

  const hasGranularAccess = companyAccess === "all" || (companyAccess !== undefined && Array.isArray(companyAccess));
  const hasAccess = canViewList || isOwnCompany || hasGranularAccess;

  const [company, setCompany] = useState<Company | null>(null);
  const [dashboards, setDashboards] = useState<Dashboard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!params?.companyId) return;

    async function fetchData() {
      try {
        setLoading(true);
        setError(null);

        const companyRef = doc(db, "companies", params.companyId);
        const companySnap = await getDoc(companyRef);

        if (!companySnap.exists()) {
          setError("Empresa não encontrada.");
          setLoading(false);
          return;
        }

        const companyData = companySnap.data() as Partial<Company>;
        setCompany({
          id: companySnap.id,
          name: companyData.name ?? companySnap.id,
        });

        const q = query(
          collection(db, "dashboards"),
          where("companyId", "==", params.companyId)
        );
        const dashboardsSnap = await getDocs(q);

        let dashboardsData: Dashboard[] = dashboardsSnap.docs.map((docSnap) => {
          const d = docSnap.data() as Partial<Dashboard>;
          return {
            id: docSnap.id,
            name: d.name ?? docSnap.id,
            description: d.description,
          };
        });

        // Filtra os dashboards que o utilizador pode ver nesta empresa
        // Só aplica filtro granular se NÃO tem canViewList (acesso global) e NÃO é master admin
        if (!isMasterAdmin && !canViewList && companyAccess !== "all") {
          const allowedList = Array.isArray(companyAccess) ? companyAccess : [];
          dashboardsData = dashboardsData.filter(d => allowedList.includes(d.id));
        }

        setDashboards(dashboardsData);
      } catch (err) {
        console.error("Erro ao carregar dashboards da empresa:", err);
        setError("Não foi possível carregar os dashboards desta empresa.");
      } finally {
        setLoading(false);
      }
    }

    if (canViewList || isOwnCompany || hasGranularAccess) {
      fetchData();
    }
  }, [params?.companyId, canViewList, companyAccess, isMasterAdmin, isOwnCompany]);

  if (!hasAccess) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <p className="text-sm text-muted-foreground">
          Você não tem permissão para visualizar esta página.
        </p>
      </main>
    );
  }

  if (loading) {
    return <BrandCardListSkeleton label="Carregando dashboards" />;
  }

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <div className="space-y-4 text-center">
          <p className="text-red-600">{error}</p>
          <Button variant="outline" onClick={() => router.push("/dashboard")}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Voltar para clientes
          </Button>
        </div>
      </main>
    );
  }

  return (
    <main className="brand-page px-4 pt-24 pb-12 md:px-8 md:pt-28">
      <div className="w-full space-y-8">
        <header className="brand-catalog-heading flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h1 className="text-2xl font-sans font-semibold">
              Dashboards – {company?.name ?? "Empresa"}
            </h1>
            <p className="text-sm text-muted-foreground font-sans">
              Selecione um dashboard para visualizar o relatório do Power BI.
            </p>
          </div>
          {canViewList && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => router.push("/dashboard")}
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              Voltar
            </Button>
          )}
        </header>

        {dashboards.length === 0 ? (
          <Card className="shadow-md">
            <CardHeader>
              <CardTitle className="font-sans">Nenhum dashboard cadastrado</CardTitle>
            </CardHeader>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {dashboards.map((dashboard) => (
              <Link key={dashboard.id} href={`/dashboard/${params.companyId}/${dashboard.id}`} className="block">
                <Card className="brand-catalog-card">
                  <CardHeader className="flex flex-row items-center gap-4">
                    <span className="brand-catalog-icon">
                      <BarChart3 className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <CardTitle className="min-w-0 flex-1 text-base text-[#f1e8d9]">{dashboard.name}</CardTitle>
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

export default function ProtectedCompanyDashboardsPage() {
  return (
    <ProtectedRoute requireModule="dashboard">
      <CompanyDashboardsPage />
    </ProtectedRoute>
  );
}

