"use client";

import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { Users, Building2, LayoutDashboard, UserPlus, Building, Layout, Trash2, FileText, Info, ChartNoAxesCombined, Settings2, ListChecks, CircleCheck, CircleX } from "lucide-react";
import Link from "next/link";
import { useState, useEffect } from "react";
import { doc, getDoc, getDocs, collection, getCountFromServer, query } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useRouter } from "next/navigation";

interface Stats {
  totalUsers: number;
  totalCompanies: number;
  totalDashboards: number;
  activeDashboards: number;
}

interface AuditLog {
  id: string;
  action: string;
  actorUid: string;
  actorName?: string;
  targetType: string;
  targetId?: string;
  targetName?: string;
  details?: Record<string, unknown>;
  createdAt: unknown;
}

const actionLabels: Record<string, string> = {
  USER_CREATE: "criou usuário",
  USER_DELETE: "excluiu usuário",
  USER_ROLE_UPDATE: "alterou role de",
  USER_AUTHZ_UPDATE: "alterou autorização de",
  COMPANY_CREATE: "criou empresa",
  COMPANY_UPDATE: "atualizou empresa",
  COMPANY_DELETE: "excluiu empresa",
  DASHBOARD_CREATE: "criou dashboard",
  DASHBOARD_UPDATE: "atualizou dashboard",
  DASHBOARD_DELETE: "excluiu dashboard",
};

function formatRelativeTime(timestamp: unknown): string {
  if (!timestamp || typeof timestamp !== 'object') return "data不明";
  const value = 'seconds' in timestamp ? timestamp.seconds
    : '_seconds' in timestamp ? timestamp._seconds : null;
  if (typeof value !== 'number') return "data不明";
  
  const date = new Date(value * 1000);
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).replace(',', ' - ');
}

export default function AdminPage() {
  const { userData, isAdmin, isMasterAdmin, loading: authLoading, sessionReady } = useAuth();
  const router = useRouter();
  const hasEditPermission = isMasterAdmin || userData?.permissions?.canEdit;
  const [companyName, setCompanyName] = useState<string>("");
  const [stats, setStats] = useState<Stats>({ totalUsers: 0, totalCompanies: 0, totalDashboards: 0, activeDashboards: 0 });
  const [recentActivity, setRecentActivity] = useState<AuditLog[]>([]);
  const [loadingStats, setLoadingStats] = useState(true);
  const [loadingActivity, setLoadingActivity] = useState(true);
  const [activityError, setActivityError] = useState<string | null>(null);

  useEffect(() => {
    if (userData?.companyId) {
      getDoc(doc(db, "companies", userData.companyId)).then((snap) => {
        if (snap.exists()) {
          setCompanyName(snap.data().name);
        }
      });
    }
  }, [userData?.companyId]);

  useEffect(() => {
    if (authLoading || !isAdmin) return;
    const fetchStats = async () => {
      try {
        const [usersSnap, companiesSnap, dashboardsSnap] = await Promise.all([
          getCountFromServer(collection(db, "users")),
          getCountFromServer(collection(db, "companies")),
          getCountFromServer(collection(db, "dashboards")),
        ]);
        
        const dashboardsQuery = query(collection(db, "dashboards"));
        const allDashboards = (await getDocs(dashboardsQuery)).docs;
        const activeCount = allDashboards.filter(d => d.data().active === true).length;

        setStats({
          totalUsers: usersSnap.data().count,
          totalCompanies: companiesSnap.data().count,
          totalDashboards: dashboardsSnap.data().count,
          activeDashboards: activeCount,
        });
      } catch (error) {
        console.error("Erro ao buscar estatísticas:", error);
      } finally {
        setLoadingStats(false);
      }
    };
    fetchStats();
  }, [authLoading, isAdmin]);

  useEffect(() => {
    if (authLoading || !sessionReady || !isMasterAdmin) return;
    const fetchActivity = async () => {
      setLoadingActivity(true);
      setActivityError(null);
      try {
        const response = await fetch("/api/admin/activity");
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        
        if (data.logs) {
          setRecentActivity(data.logs);
        }
      } catch (error) {
        console.error("Erro ao buscar atividade recente:", error);
        setActivityError("Não foi possível carregar a atividade recente.");
      } finally {
        setLoadingActivity(false);
      }
    };
    fetchActivity();
  }, [authLoading, sessionReady, isMasterAdmin]);

  useEffect(() => {
    if (userData && !isAdmin && !isMasterAdmin) {
      router.replace("/dashboard");
    }
  }, [userData, isAdmin, isMasterAdmin, router]);

  if (userData && !isAdmin && !isMasterAdmin) {
    return null; 
  }

  return (
    <ProtectedRoute>
      <main className="brand-page container mx-auto px-4 pt-20 pb-10 md:px-8">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="border-l-2 border-primary pl-5">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Visão geral</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Painel Administrativo</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Bem-vindo, {userData?.displayName || userData?.email}
            </p>
          </div>

          {/* Suas Informações + Estatísticas */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Suas Informações */}
            <Card className="bg-card border border-primary/20 shadow-lg shadow-primary/5">
              <CardHeader>
                <CardTitle className="text-foreground flex items-center gap-2 font-sans">
                  <Info className="h-5 w-5 text-primary" aria-hidden="true" /> Suas Informações
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 gap-4">
                  <div>
                    <p className="font-sans font-semibold text-foreground">Email:</p>
                    <p className="text-muted-foreground font-sans">{userData?.email}</p>
                  </div>
                  <div>
                    <p className="font-sans font-semibold text-foreground">Nível de Acesso:</p>
                    <p className="text-muted-foreground font-sans">
                      {userData?.role === "master_admin" && "Master Administrador"}
                      {userData?.role === "admin" && "Administrador"}
                      {userData?.role === "user" && "Usuário"}
                      {hasEditPermission && userData?.role !== "master_admin" && " (Com Permissão de Edição)"}
                    </p>
                  </div>
                  {userData?.lastLogin && (
                    <div>
                      <p className="font-sans font-semibold text-foreground">Último Acesso:</p>
                      <p className="text-muted-foreground font-sans">
                        {new Date(userData.lastLogin.seconds * 1000).toLocaleString("pt-BR")}
                      </p>
                    </div>
                  )}
                  {userData?.companyId && (
                    <div>
                      <p className="font-sans font-semibold text-foreground">Empresa:</p>
                      <p className="text-muted-foreground font-sans">{companyName || "Carregando..."}</p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Estatísticas */}
            <Card className="bg-card border border-primary/20 shadow-lg shadow-primary/5">
              <CardHeader>
                <CardTitle className="text-foreground flex items-center gap-2 font-sans">
                  <ChartNoAxesCombined className="h-5 w-5 text-primary" aria-hidden="true" /> Estatísticas
                </CardTitle>
              </CardHeader>
              <CardContent>
                {loadingStats ? (
                  <div className="grid grid-cols-2 gap-4" role="status" aria-label="Carregando estatísticas">
                    {Array.from({ length: 4 }, (_, index) => (
                      <div key={index} className="rounded-lg bg-muted/50 p-4" aria-hidden="true">
                        <div className="brand-skeleton mx-auto mb-3 h-6 w-6 rounded" />
                        <div className="brand-skeleton mx-auto mb-2 h-7 w-12 rounded" />
                        <div className="brand-skeleton mx-auto h-3 w-20 rounded" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-4">
                    <div className="bg-muted/50 rounded-lg p-4 text-center">
                      <Users className="w-6 h-6 mx-auto mb-2 text-primary" />
                      <p className="text-2xl font-sans font-bold text-foreground">{stats.totalUsers}</p>
                      <p className="text-sm text-muted-foreground font-sans">Usuários</p>
                    </div>
                    <div className="bg-muted/50 rounded-lg p-4 text-center">
                      <Building2 className="w-6 h-6 mx-auto mb-2 text-primary" />
                      <p className="text-2xl font-sans font-bold text-foreground">{stats.totalCompanies}</p>
                      <p className="text-sm text-muted-foreground font-sans">Empresas</p>
                    </div>
                    <div className="bg-muted/50 rounded-lg p-4 text-center">
                      <LayoutDashboard className="w-6 h-6 mx-auto mb-2 text-primary" />
                      <p className="text-2xl font-sans font-bold text-foreground">{stats.totalDashboards}</p>
                      <p className="text-sm text-muted-foreground font-sans">Dashboards</p>
                    </div>
                    <div className="bg-muted/50 rounded-lg p-4 text-center">
                      <div className="flex justify-center gap-3 mb-1">
                        <CircleCheck className="h-5 w-5 text-green-400" aria-label="Ativos" />
                        <CircleX className="h-5 w-5 text-red-400" aria-label="Inativos" />
                      </div>
                      <p className="text-xl font-sans font-bold text-foreground">{stats.activeDashboards} / {stats.totalDashboards}</p>
                      <p className="text-sm text-muted-foreground font-sans">Dashboards Ativos</p>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

{/* Ferramentas Administrativas */}
            {isAdmin && (
            <Card className="bg-card border border-primary/20 shadow-lg shadow-primary/5">
              <CardHeader>
                <CardTitle className="text-foreground flex items-center gap-2 font-sans">
                  <Settings2 className="h-5 w-5 text-primary" aria-hidden="true" /> Ferramentas de Administração
                </CardTitle>
                <CardDescription className="text-muted-foreground font-sans">
                  Gerenciamento de usuários, clientes e dashboards do portal
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap gap-3">
                  <Button asChild variant="outline" className="font-sans font-semibold text-base justify-start min-w-[180px] border-border text-foreground/80 hover:border-primary hover:text-primary hover:bg-primary/10 transition-colors">
                    <Link href="/admin/users" className="inline-flex items-center">
                      <Users className="w-4 h-4 mr-2" />
                      Gerenciar Usuários
                    </Link>
                  </Button>

                  <Button asChild variant="outline" className="font-sans font-semibold text-base justify-start min-w-[200px] border-border text-foreground/80 hover:border-primary hover:text-primary hover:bg-primary/10 transition-colors">
                    <Link href="/admin/companies" className="inline-flex items-center">
                      <Building2 className="w-4 h-4 mr-2" />
                      Gerenciar Empresas
                    </Link>
                  </Button>

                  <Button asChild variant="outline" className="font-sans font-semibold text-base justify-start min-w-[200px] border-border text-foreground/80 hover:border-primary hover:text-primary hover:bg-primary/10 transition-colors">
                    <Link href="/admin/dashboards" className="inline-flex items-center">
                      <LayoutDashboard className="w-4 h-4 mr-2" />
                      Gerenciar Dashboards
                    </Link>
                  </Button>

                  <Button asChild variant="outline" className="font-sans font-semibold text-base justify-start min-w-[200px] border-border text-foreground/80 hover:border-primary hover:text-primary hover:bg-primary/10 transition-colors">
                    <Link href="/admin/resources" className="inline-flex items-center">
                      <FileText className="w-4 h-4 mr-2" />
                      Gerenciar Recursos
                    </Link>
                  </Button>
                </div>
                <div className="text-sm text-muted-foreground/80 pt-2 font-sans">
                  {isMasterAdmin 
                    ? "Você tem acesso completo como Master Administrador." 
                    : "Você tem acesso de Administrador. Suas ações podem ser limitadas de acordo com as suas permissões."}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Atividade Recente */}
          {isMasterAdmin && (
          <Card className="bg-card border border-primary/20 shadow-lg shadow-primary/5">
            <CardHeader>
              <CardTitle className="text-foreground flex items-center gap-2 font-sans">
                <ListChecks className="h-5 w-5 text-primary" aria-hidden="true" /> Atividade Recente
              </CardTitle>
            </CardHeader>
            <CardContent>
              {loadingActivity ? (
                <div className="space-y-3" role="status" aria-label="Carregando atividade recente">
                  {Array.from({ length: 3 }, (_, index) => (
                    <div key={index} className="flex items-center gap-3 rounded-lg bg-muted/50 p-3" aria-hidden="true">
                      <div className="brand-skeleton h-8 w-8 shrink-0 rounded-full" />
                      <div className="brand-skeleton h-4 w-3/4 rounded" />
                    </div>
                  ))}
                </div>
              ) : activityError ? (
                <p className="text-muted-foreground text-center py-4 font-sans">{activityError}</p>
              ) : recentActivity.length === 0 ? (
                <p className="text-muted-foreground text-center py-4 font-sans">Nenhuma atividade registrada ainda.</p>
              ) : (
                <div className="space-y-3">
                  {recentActivity.map((log) => (
                    <div key={log.id} className="flex items-center gap-3 p-3 bg-muted/50 rounded-lg">
                      <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary/20 flex items-center justify-center">
                        {log.action.includes("USER") && <UserPlus className="w-4 h-4 text-primary" />}
                        {log.action.includes("COMPANY") && <Building className="w-4 h-4 text-primary" />}
                        {log.action.includes("DASHBOARD") && <Layout className="w-4 h-4 text-primary" />}
                        {log.action.includes("DELETE") && <Trash2 className="w-4 h-4 text-red-400" />}
                      </div>
                      <div className="flex-1">
                        <p className="text-foreground text-sm font-sans">
                          <span className="text-primary font-medium">{log.actorName || 'Usuário'}</span>
                          {' '}{actionLabels[log.action] || log.action}
                          {log.targetName && <span className="text-foreground/80"> → {log.targetName}</span>}
                        </p>
                        {(log.details?.email as string) && (
                          <p className="text-muted-foreground/80 text-xs font-sans">{log.details?.email as string}</p>
                        )}
                      </div>
                      <div className="flex-shrink-0">
                        <p className="text-muted-foreground/80 text-xs font-sans">{formatRelativeTime(log.createdAt)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
          )}
        </div>
      </main>
    </ProtectedRoute>
  );
}
