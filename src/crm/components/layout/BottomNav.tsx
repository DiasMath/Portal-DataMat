"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ClipboardPlus, Grid3X3, KanbanSquare, LayoutDashboard, ListTodo } from "lucide-react";
import { cn } from "@/lib/utils";

const tabs = [
  ["/crm/dashboard", "Dashboard", LayoutDashboard],
  ["/crm/cadastro", "Cadastro", ClipboardPlus],
  ["/crm/planilha", "Planilha", Grid3X3],
  ["/crm/pipeline", "Pipeline", KanbanSquare],
  ["/crm/dia-a-dia", "Dia a Dia", ListTodo],
] as const;

export function BottomNav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Navegação mobile do CRM"
      className="fixed bottom-0 left-0 right-0 z-crm-sticky border-t border-border/40 bg-crm-background md:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
    >
      <div className="flex items-center justify-around px-2 py-1">
        {tabs.map(([href, label, Icon]) => {
          const active = href === "/crm/cadastro" ? pathname.startsWith(href) : pathname === href;
          return (
            <Link
              key={href}
              href={href}
              className={cn(
                "crm-touch flex flex-col items-center justify-center gap-0.5 rounded-lg px-2 py-1 text-[10px] font-medium transition-colors crm-focus",
                active ? "text-crm-accent" : "text-muted-foreground"
              )}
            >
              <Icon className="size-5" />
              <span>{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
