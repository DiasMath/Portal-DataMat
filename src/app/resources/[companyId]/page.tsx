"use client";

import { BrandCardListSkeleton } from "@/components/brand/BrandCardListSkeleton";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { useAuth } from "@/contexts/AuthContext";
import { catalogScope } from "@/lib/catalog-access";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FileText, FileSpreadsheet, ArrowLeft, ExternalLink } from "lucide-react";

interface Company {
  id: string;
  name: string;
}

interface Resource {
  id: string;
  name: string;
  description?: string;
  url: string;
  type: string;
  active: boolean;
}

function safeExternalUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function CompanyResourcesPage() {
  const { isMasterAdmin, userData } = useAuth();
  const params = useParams<{ companyId: string }>();
  
  // Master admin tem acesso total
  // Se tem canViewResourceList, pode ver todos os recursos permitidos
  // Se não tem canView mas tem companyId, pode ver recursos da empresa dele por padrão
  const canViewList = isMasterAdmin || (userData?.permissions?.canViewResourceList === true &&
    Object.keys(userData.permissions.allowedResources ?? {}).length === 0);
  
  const router = useRouter();
  const hasAccess = Boolean(userData && params?.companyId && catalogScope(userData, "resource", params.companyId));

  const [company, setCompany] = useState<Company | null>(null);
  const [resources, setResources] = useState<Resource[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!params?.companyId) return;

    async function fetchData() {
      try {
        setLoading(true);
        setError(null);

        const response = await fetch(`/api/catalog/${encodeURIComponent(params.companyId)}?kind=resource`, { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json() as { company: Company; items: Resource[] };
        setCompany(data.company);
        setResources(data.items);
      } catch (err) {
        console.error("Erro ao carregar recursos da empresa:", err);
        setError("Não foi possível carregar os recursos desta empresa.");
      } finally {
        setLoading(false);
      }
    }

    if (hasAccess) {
      fetchData();
    }
  }, [params?.companyId, hasAccess]);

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
    return <BrandCardListSkeleton label="Carregando recursos" />;
  }

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <div className="space-y-4 text-center">
          <p className="text-red-600">{error}</p>
          <Button variant="outline" onClick={() => router.push("/resources")}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Voltar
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
              Recursos – {company?.name ?? "Empresa"}
            </h1>
            <p className="text-sm text-muted-foreground font-sans">
              Selecione um recurso para visualizar.
            </p>
          </div>
          {canViewList && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => router.push("/resources")}
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              Voltar
            </Button>
          )}
        </header>

        {resources.length === 0 ? (
          <Card className="shadow-md">
            <CardHeader>
              <CardTitle className="font-sans">Nenhum recurso cadastrado</CardTitle>
            </CardHeader>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {resources.map((resource) => {
              const url = safeExternalUrl(resource.url);
              return (
                <a
                  key={resource.id}
                  href={url}
                  target={url ? "_blank" : undefined}
                  rel={url ? "noopener noreferrer" : undefined}
                  aria-disabled={!url}
                  className={url ? "block" : "block cursor-not-allowed opacity-60"}
                >
                  <Card className="brand-catalog-card">
                    <CardHeader className="flex flex-row items-center gap-4">
                      <span className="brand-catalog-icon">
                        {resource.type === "form" ? (
                          <FileText className="h-5 w-5" aria-hidden="true" />
                        ) : (
                          <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
                        )}
                      </span>
                      <CardTitle className="min-w-0 flex-1 text-base text-[#f1e8d9]">{resource.name}</CardTitle>
                      <ExternalLink className="brand-catalog-arrow" aria-hidden="true" />
                    </CardHeader>
                    {resource.description && (
                      <div className="px-6 pb-4">
                        <p className="line-clamp-2 text-sm text-muted-foreground">{resource.description}</p>
                      </div>
                    )}
                    {!url && <p className="px-6 pb-4 text-xs text-muted-foreground">Link indisponível</p>}
                  </Card>
                </a>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}

export default function ProtectedCompanyResourcesPage() {
  return (
    <ProtectedRoute requireModule="resources">
      <CompanyResourcesPage />
    </ProtectedRoute>
  );
}
