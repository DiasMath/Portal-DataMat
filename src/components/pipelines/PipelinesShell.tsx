"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, Database, LayoutDashboard, ListTree, PanelLeftClose, PanelLeftOpen, PlayCircle, Workflow } from "lucide-react";

const navigation = [
  { href: "/pipelines", label: "Painel", icon: LayoutDashboard },
  { href: "/pipelines/runs", label: "Execuções", icon: Activity },
  { href: "/pipelines/jobs", label: "Jobs e mappings", icon: Database },
  { href: "/pipelines/catalog", label: "Rascunhos", icon: ListTree },
  { href: "/pipelines/manual", label: "Comandos manuais", icon: PlayCircle },
  { href: "/pipelines/flows", label: "Editor de flows", icon: Workflow },
] as const;

function activePath(pathname: string, href: string): boolean {
  if (href === "/pipelines/flows" && (pathname === "/pipelines/demo" || pathname.startsWith("/pipelines/demo/"))) return true;
  return href === "/pipelines" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

export function PipelinesShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const expanded = hovered || pinned;
  return (
    <div className="min-h-screen bg-[#15161b] pt-16 text-[#f5f0e7] lg:flex">
      <div className="relative z-40 hidden h-[calc(100vh-4rem)] w-[4.25rem] shrink-0 lg:sticky lg:top-16 lg:block">
        <aside
          aria-label="Menu de Pipelines"
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onFocusCapture={() => setHovered(true)}
          onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setHovered(false); }}
          className={`absolute inset-y-0 left-0 z-40 flex flex-col overflow-hidden border-r border-white/10 bg-[#191a1e] shadow-[12px_0_28px_rgba(0,0,0,0.12)] transition-[width] duration-300 ease-in-out ${expanded ? "w-[14rem]" : "w-[4.25rem]"}`}
        >
          <div className="flex h-[5.25rem] shrink-0 items-center gap-3 border-b border-white/10 px-[1.125rem]">
            <Workflow className="size-8 shrink-0 rounded-lg bg-[#ffb03f]/10 p-1.5 text-[#ffb03f]" aria-hidden="true" />
            <div className={`min-w-0 whitespace-nowrap transition-opacity duration-200 ${expanded ? "opacity-100" : "opacity-0"}`}>
              <p className="text-sm font-semibold">Pipelines</p>
              <p className="text-[.6875rem] text-[#92918f]">Operação de dados</p>
            </div>
            {expanded && <button type="button" onClick={() => { setPinned((value) => !value); setHovered(false); }} aria-label={pinned ? "Recolher menu de Pipelines" : "Fixar menu de Pipelines aberto"} title={pinned ? "Recolher menu" : "Fixar menu aberto"} className="ml-auto rounded-md p-1 text-[#92918f] hover:bg-white/10 hover:text-[#f5f0e7]">{pinned ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}</button>}
          </div>
          <nav className="space-y-1 p-2.5" aria-label="Navegação de Pipelines">
            {navigation.map(({ href, label, icon: Icon }) => {
              const active = activePath(pathname, href);
              return (
                <Link key={href} href={href} aria-label={label} title={!expanded ? label : undefined} aria-current={active ? "page" : undefined} className={`flex h-10 items-center gap-3 overflow-hidden rounded-lg px-[.8125rem] text-sm font-medium transition-colors ${active ? "bg-[#ffb03f]/10 text-[#ffb03f]" : "text-[#b9b6b1] hover:bg-white/[.05] hover:text-[#f5f0e7]"}`}>
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  <span className={`whitespace-nowrap transition-opacity duration-200 ${expanded ? "opacity-100" : "opacity-0"}`}>{label}</span>
                </Link>
              );
            })}
          </nav>
        </aside>
      </div>
      <nav className="sticky top-16 z-30 flex gap-1 overflow-x-auto border-b border-white/10 bg-[#191a1e] px-3 py-2 lg:hidden" aria-label="Navegação de Pipelines">
        {navigation.map(({ href, label, icon: Icon }) => {
          const active = activePath(pathname, href);
          return (
            <Link key={href} href={href} aria-current={active ? "page" : undefined} className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium ${active ? "bg-[#ffb03f]/10 text-[#ffb03f]" : "text-[#b9b6b1]"}`}>
              <Icon className="size-3.5" aria-hidden="true" />{label}
            </Link>
          );
        })}
      </nav>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
