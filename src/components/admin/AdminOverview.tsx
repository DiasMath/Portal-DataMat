"use client";

import Link from "next/link";
import {
  ArrowUpRight,
  Building2,
  FileText,
  LayoutDashboard,
  ListChecks,
  ShieldCheck,
  Users,
} from "lucide-react";

export interface AdminStats {
  totalUsers: number;
  totalCompanies: number;
  totalDashboards: number;
  activeDashboards: number;
}

export interface AuditLog {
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

type AdminOverviewProps = {
  displayName: string;
  email?: string;
  role: string;
  lastLogin?: number;
  companyName?: string;
  isAdmin: boolean;
  isMasterAdmin: boolean;
  canViewUserDirectory: boolean;
  hasEditPermission: boolean;
  stats: AdminStats;
  loadingStats: boolean;
  recentActivity: AuditLog[];
  loadingActivity: boolean;
  activityError: string | null;
};

const managementLinks = [
  { href: "/admin/users", label: "Usuários", detail: "Acessos e permissões", icon: Users },
  { href: "/admin/companies", label: "Empresas", detail: "Clientes e organizações", icon: Building2 },
  { href: "/admin/dashboards", label: "Dashboards", detail: "Relatórios publicados", icon: LayoutDashboard },
  { href: "/admin/resources", label: "Recursos", detail: "Arquivos e links", icon: FileText },
];

const actionLabels: Record<string, string> = {
  USER_CREATE: "criou usuário",
  USER_DELETE: "excluiu usuário",
  USER_ROLE_UPDATE: "alterou função de",
  USER_AUTHZ_UPDATE: "alterou autorização de",
  COMPANY_CREATE: "criou empresa",
  COMPANY_UPDATE: "atualizou empresa",
  COMPANY_DELETE: "excluiu empresa",
  DASHBOARD_CREATE: "criou dashboard",
  DASHBOARD_UPDATE: "atualizou dashboard",
  DASHBOARD_DELETE: "excluiu dashboard",
};

function formatActivityDate(timestamp: unknown): string {
  if (!timestamp || typeof timestamp !== "object") return "Data indisponível";
  const value = "seconds" in timestamp
    ? timestamp.seconds
    : "_seconds" in timestamp ? timestamp._seconds : null;
  if (typeof value !== "number") return "Data indisponível";
  return new Date(value * 1000).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function StatCard({ label, value, icon: Icon }: {
  label: string;
  value: string | number;
  icon: typeof Users;
}) {
  return (
    <div className="brand-admin-stat">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[.8125rem] font-medium text-[#b9b6b1]">{label}</p>
        <Icon className="size-[1.125rem] shrink-0 text-[#ffb03f]" aria-hidden="true" />
      </div>
      <p className="mt-6 text-[1.75rem] font-semibold tracking-tight text-[#f1e8d9]">{value}</p>
    </div>
  );
}

export function AdminOverview({
  displayName,
  email,
  role,
  lastLogin,
  companyName,
  isAdmin,
  isMasterAdmin,
  canViewUserDirectory,
  hasEditPermission,
  stats,
  loadingStats,
  recentActivity,
  loadingActivity,
  activityError,
}: AdminOverviewProps) {
  return (
    <main className="brand-page min-h-screen px-4 pb-14 pt-20 md:px-7 md:pt-24">
      <div className="w-full space-y-8">
        <header className="brand-admin-hero">
          <div className="relative z-10 max-w-2xl">
            <p className="brand-admin-eyebrow">ÁREA DE GESTÃO</p>
            <h1 className="mt-4 text-[2rem] font-semibold tracking-tight text-[#f1e8d9] sm:text-[2.7rem]">
              Painel administrativo
            </h1>
            <p className="mt-3 text-[.9375rem] text-[#b9b6b1]">
              Bem-vindo, <span className="text-[#f1e8d9]">{displayName}</span>. Acompanhe o Portal e acesse as áreas de gestão.
            </p>
          </div>
          <span className="brand-admin-hero-mark" aria-hidden="true" />
        </header>

        <section aria-labelledby="admin-stats-title">
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <p className="brand-admin-section-kicker">VISÃO GERAL</p>
              <h2 id="admin-stats-title" className="mt-1 text-lg font-semibold text-[#f1e8d9]">O Portal em números</h2>
            </div>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4" aria-busy={loadingStats}>
            {loadingStats ? (
              Array.from({ length: canViewUserDirectory ? 4 : 3 }, (_, index) => (
                <div key={index} className="brand-admin-stat" role="status" aria-label="Carregando estatísticas">
                  <div className="brand-skeleton h-4 w-24 rounded" />
                  <div className="brand-skeleton mt-6 h-8 w-16 rounded" />
                </div>
              ))
            ) : (
              <>
                {canViewUserDirectory && <StatCard label="Usuários" value={stats.totalUsers} icon={Users} />}
                <StatCard label="Empresas" value={stats.totalCompanies} icon={Building2} />
                <StatCard label="Dashboards" value={stats.totalDashboards} icon={LayoutDashboard} />
                <StatCard label="Dashboards ativos" value={`${stats.activeDashboards} / ${stats.totalDashboards}`} icon={ShieldCheck} />
              </>
            )}
          </div>
        </section>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
          {isAdmin && (
            <section aria-labelledby="admin-tools-title" className="brand-admin-panel">
              <p className="brand-admin-section-kicker">ACESSO RÁPIDO</p>
              <h2 id="admin-tools-title" className="mt-1 text-lg font-semibold text-[#f1e8d9]">Gerenciar o Portal</h2>
              <p className="mt-2 text-[.8125rem] text-[#b9b6b1]">Escolha a área que deseja administrar.</p>
              <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
                {managementLinks.filter(({ href }) => canViewUserDirectory || href !== "/admin/users").map(({ href, label, detail, icon: Icon }) => (
                  <Link href={href} key={href} className="brand-admin-link group">
                    <span className="brand-admin-link-icon"><Icon className="size-[1.125rem]" aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[.9375rem] font-semibold text-[#f1e8d9]">{label}</span>
                      <span className="mt-0.5 block text-xs text-[#b9b6b1]">{detail}</span>
                    </span>
                    <ArrowUpRight className="size-4 shrink-0 text-[#b9b6b1] transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-[#ffb03f]" aria-hidden="true" />
                  </Link>
                ))}
              </div>
            </section>
          )}

          <section aria-labelledby="admin-account-title" className="brand-admin-panel">
            <p className="brand-admin-section-kicker">SUA CONTA</p>
            <h2 id="admin-account-title" className="mt-1 text-lg font-semibold text-[#f1e8d9]">Acesso atual</h2>
            <dl className="mt-5 space-y-4 text-[.8125rem]">
              <div>
                <dt className="text-[#b9b6b1]">E-mail</dt>
                <dd className="mt-1 break-all font-medium text-[#f1e8d9]">{email || "—"}</dd>
              </div>
              <div>
                <dt className="text-[#b9b6b1]">Nível de acesso</dt>
                <dd className="mt-1 font-medium text-[#f1e8d9]">
                  {role}{hasEditPermission && !isMasterAdmin ? " · edição habilitada" : ""}
                </dd>
              </div>
              {companyName && (
                <div>
                  <dt className="text-[#b9b6b1]">Empresa</dt>
                  <dd className="mt-1 font-medium text-[#f1e8d9]">{companyName}</dd>
                </div>
              )}
              {lastLogin && (
                <div>
                  <dt className="text-[#b9b6b1]">Último acesso</dt>
                  <dd className="mt-1 font-medium text-[#f1e8d9]">{new Date(lastLogin * 1000).toLocaleString("pt-BR")}</dd>
                </div>
              )}
            </dl>
          </section>
        </div>

        {isMasterAdmin && (
          <section aria-labelledby="admin-activity-title" className="brand-admin-panel">
            <div className="flex items-center gap-3">
              <ListChecks className="size-[1.125rem] text-[#ffb03f]" aria-hidden="true" />
              <h2 id="admin-activity-title" className="text-lg font-semibold text-[#f1e8d9]">Atividade recente</h2>
            </div>
            {loadingActivity ? (
              <div className="mt-5 space-y-2.5" role="status" aria-label="Carregando atividade recente">
                {Array.from({ length: 3 }, (_, index) => (
                  <div key={index} className="brand-skeleton h-12 rounded-lg" />
                ))}
              </div>
            ) : activityError ? (
              <p className="mt-5 text-[.8125rem] text-[#b9b6b1]">{activityError}</p>
            ) : recentActivity.length === 0 ? (
              <p className="mt-5 text-[.8125rem] text-[#b9b6b1]">Nenhuma atividade registrada ainda.</p>
            ) : (
              <div className="mt-5 max-h-72 overflow-y-auto overscroll-contain pr-2" role="region" aria-labelledby="admin-activity-title" tabIndex={0}>
                <ol className="divide-y divide-white/10">
                  {recentActivity.map((log) => (
                    <li key={log.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-5">
                      <p className="min-w-0 text-[.8125rem] text-[#f1e8d9]">
                        <span className="font-semibold text-[#ffb03f]">{log.actorName || "Usuário"}</span>
                        {" "}{actionLabels[log.action] || log.action}
                        {log.targetName && <span className="text-[#b9b6b1]"> → {log.targetName}</span>}
                      </p>
                      <time className="shrink-0 text-xs text-[#b9b6b1]">{formatActivityDate(log.createdAt)}</time>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
