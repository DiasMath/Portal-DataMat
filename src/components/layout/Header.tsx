"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { UserNav } from "./UserNav";
import { isPortalBrandPath } from "@/lib/portal-brand";
import { canAccessPortalModule, type PortalModule } from "@/lib/portal-access";
import { ChartNoAxesCombined, Database, FolderOpen, LayoutDashboard, Menu, PanelsTopLeft, Users, Workflow } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export function Header() {
  const { user, userData } = useAuth();
  const pathname = usePathname();
  const branded = isPortalBrandPath(pathname) || pathname.startsWith('/studio') || pathname.startsWith('/crm');
  const embeddedDashboard = /^\/dashboard\/[^/]+\/[^/]+(?:\/responsive-preview)?\/?$/.test(pathname);

  if (branded) {
    const modules: Array<{ module: PortalModule; href: string; label: string; icon: typeof Menu }> = [
      { module: "admin", href: "/admin", label: "Administração", icon: Users },
      { module: "dashboard", href: "/dashboard", label: "Dashboards", icon: LayoutDashboard },
      { module: "resources", href: "/resources", label: "Recursos", icon: FolderOpen },
      { module: "pipelines", href: "/pipelines", label: "Pipelines", icon: Workflow },
      { module: "sql-workbench", href: "/sql-workbench", label: "SQL Workbench", icon: Database },
      { module: "studio", href: "/studio", label: "Studio", icon: PanelsTopLeft },
      { module: "crm", href: "/crm", label: "CRM", icon: ChartNoAxesCombined },
    ];
    const links = modules.filter(({ module }) => canAccessPortalModule(userData, module));

    return (
      <header className={`fixed inset-x-0 top-0 z-50 border-b border-white/10 text-[#f1e8d9] backdrop-blur-xl ${embeddedDashboard ? "h-[42px] bg-[#171719]" : "h-16 bg-[#171719]/95"}`}>
        <div className="flex h-full w-full items-center gap-2 px-4 md:px-8 lg:gap-6">
          <Link href="/" aria-label="DATAMAT, início do Portal" className="flex shrink-0 items-center gap-3">
            <Image
              src="/brand/datamat-horizontal.svg"
              alt="DATAMAT"
              width={174}
              height={35}
              priority
              className={`${embeddedDashboard ? "h-7" : "h-8"} w-auto max-w-[96px] sm:max-w-[150px] lg:max-w-none`}
            />
            <span className="hidden border-l border-white/15 pl-3 text-[10px] font-bold tracking-[0.22em] text-[#b9b6b1] lg:block">
              PORTAL
            </span>
          </Link>
          <nav aria-label="Navegação do Portal" className="ml-auto hidden min-w-0 items-center whitespace-nowrap lg:flex lg:gap-4 xl:gap-6">
            {links.map(({ href, label }, index) => {
              const active = pathname === href || pathname.startsWith(href + "/");
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={
                    `relative shrink-0 items-center justify-center text-[13px] font-medium transition-colors duration-200 after:absolute after:inset-x-0 after:bottom-0.5 after:h-px after:origin-left after:bg-[#ffb03f] after:transition-transform after:duration-300 ${index < 4 ? "inline-flex" : "hidden xl:inline-flex"} ${embeddedDashboard ? "py-1" : "py-2 after:bottom-1.5"} xl:text-sm ` +
                    (active
                      ? "text-[#f1e8d9] after:scale-x-100"
                      : "text-[#f1e8d9]/70 after:scale-x-0 hover:text-[#ffb03f] hover:after:scale-x-100")
                  }
                  title={label}
                >
                  <span>{label}</span>
                </Link>
              );
            })}
            {links.length > 4 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className="relative inline-flex items-center py-2 text-[13px] font-medium text-[#f1e8d9]/70 hover:text-[#ffb03f] xl:hidden">
                    Mais
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52 border-white/10 bg-[#242326] p-2 text-[#f1e8d9] xl:hidden">
                  {links.slice(4).map(({ href, label, icon: Icon }) => (
                    <DropdownMenuItem key={href} asChild className="min-h-10 cursor-pointer rounded-lg focus:bg-[#ffb03f]/10 focus:text-[#ffb03f]">
                      <Link href={href} className="flex items-center gap-3">
                        <Icon className="size-4 text-[#ffb03f]" aria-hidden="true" />
                        {label}
                      </Link>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-2 lg:ml-0">
            {user && <UserNav branded hamburger compact={embeddedDashboard} />}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Abrir módulos do Portal"
                  className={`inline-flex ${embeddedDashboard ? "size-8" : "size-10"} items-center justify-center rounded-full border border-white/15 text-[#f1e8d9] transition-colors hover:border-[#ffb03f]/50 hover:text-[#ffb03f] lg:hidden`}
                >
                  <Menu className="size-5" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60 border-white/10 bg-[#242326] p-2 text-[#f1e8d9] lg:hidden">
                {links.map(({ href, label, icon: Icon }) => {
                  const active = pathname === href || pathname.startsWith(href + "/");
                  return (
                    <DropdownMenuItem key={href} asChild className="min-h-11 cursor-pointer rounded-lg focus:bg-[#ffb03f]/10 focus:text-[#ffb03f]">
                      <Link href={href} aria-current={active ? "page" : undefined} className="flex items-center gap-3">
                        <Icon className="size-4 text-[#ffb03f]" aria-hidden="true" />
                        {label}
                      </Link>
                    </DropdownMenuItem>
                  );
                })}
                {links.length === 0 && <p className="px-2 py-2 text-xs text-[#b9b6b1]">Nenhum módulo disponível.</p>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
    );
  }

  const baseClasses =
    "flex items-center justify-between px-6 border-b border-navbar-accent/20 bg-navbar backdrop-blur supports-[backdrop-filter]:bg-navbar/95";

  return (
    <nav
      className={`${baseClasses} absolute top-0 left-0 w-full h-[42px] z-50`}
    >
      <Link
        href="/"
        className="flex items-center gap-2"
      >
        <Image
          src="/logo.png"
          alt="Datamat"
          width={32}
          height={32}
          className="h-8 w-8"
        />
        <span className="text-2xl font-datamat font-[700] leading-none -mb-1 tracking-tight">
          DATA<span className="text-yellow-text">MAT</span>
        </span>
      </Link>

      <div className="flex items-center gap-4">{user && <UserNav />}</div>
    </nav>
  );
}

