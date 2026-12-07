"use client";

import { BrandCardListSkeleton } from "@/components/brand/BrandCardListSkeleton";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { useAuth } from "@/contexts/AuthContext";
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
  const canViewList = isMasterAdmin || userData?.permissions?.canViewResourceList;
  
  // Verifica se tem permissão para esta empresa específica
  // Se não tem canViewList mas tem companyId, permite acesso por padrão (a menos que explicitamente negado)
  const userCompanyId = userData?.companyId;
  const isOwnCompany = userCompanyId === params?.companyId;
  const companyAccess = isMasterAdmin 
    ? "all" 
    : userData?.permissions?.allowedResources?.[params?.companyId ?? ""];
  
  const router = useRouter();

  // Se não pode ver a lista E não é da empresa, verifica o acesso específico
  const hasAccess = canViewList || isOwnCompany || companyAccess === "all" || (companyAccess !== undefined && Array.isArray(companyAccess));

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
          collection(db, "resources"),
          where("companyId", "==", params.companyId),
          where("active", "==", true)
        );
        const resourcesSnap = await getDocs(q);

        let resourcesData: Resource[] = resourcesSnap.docs.map((docSnap) => {
          const d = docSnap.data() as Partial<Resource>;
          return {
            id: docSnap.id,
            name: d.name ?? docSnap.id,
            description: d.description,
            url: d.url ?? "",
            type: d.type ?? "form",
            active: d.active ?? true,
          };
        });

        // Filtrar recursos baseados nas permissões do usuário (similar ao dashboard)
        if (!isMasterAdmin && companyAccess !== "all" && Array.isArray(companyAccess)) {
          resourcesData = resourcesData.filter(r => companyAccess.includes(r.id));
        }

        setResources(resourcesData);
      } catch (err) {
        console.error("Erro ao carregar recursos da empresa:", err);
        setError("Não foi possível carregar os recursos desta empresa.");
      } finally {
        setLoading(false);
      }
    }

    if (canViewList || isOwnCompany) {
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
