"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { doc, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/contexts/AuthContext";
import { ArrowLeft, BarChart3, ClipboardPlus, Grid3X3, KanbanSquare, LayoutDashboard, ListTodo, Moon, Search, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const tabs = [
  ["/crm/dashboard", "Dashboard", LayoutDashboard], ["/crm/cadastro", "Cadastro", ClipboardPlus],
  ["/crm/planilha", "Planilha", Grid3X3], ["/crm/pipeline", "Pipeline", KanbanSquare],
  ["/crm/analytics", "Analytics", BarChart3], ["/crm/dia-a-dia", "Dia a Dia", ListTodo],
] as const;

export function CrmTabBar() {
  const pathname = usePathname();
  const { resolvedTheme, setTheme } = useTheme();
  const { user } = useAuth();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const toggleTheme = () => {
    const next = resolvedTheme === "dark" ? "light" : "dark";
    setTheme(next);
    if (user) updateDoc(doc(db, "users", user.uid), { crmTheme: next }).catch(() => {});
  };

  return <nav aria-label="Seções do CRM" className="sticky top-14 z-crm-sticky border-b border-border/40 bg-crm-background px-3 py-2">
    <div className="mx-auto flex max-w-[1600px] items-center gap-3">
      <div className="flex flex-1 justify-center gap-1 overflow-x-auto rounded-xl p-1">{tabs.map(([href, label, Icon]) => {
        const active = href === "/crm/cadastro" ? pathname.startsWith(href) : pathname === href;
        const highlight = href === "/crm/dashboard" || href === "/crm/cadastro";
        return <Link key={href} href={href} className={cn("crm-touch flex items-center gap-2 rounded-lg px-3 text-sm font-medium transition-all duration-200 ease-out crm-focus", highlight ? "text-foreground/90" : "text-muted-foreground hover:text-foreground", active && "bg-crm-accent text-crm-accent-foreground")}><Icon className={cn("size-4", highlight && !active && "text-crm-accent/70")} /><span className={cn("hidden sm:inline", highlight && "font-semibold")}>{label}</span></Link>;
      })}</div>
      <div className="flex shrink-0 gap-1">
        <Button size="sm" variant="outline" className="crm-touch gap-2 text-muted-foreground" onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }))}>
          <Search className="size-3" />
          <span className="hidden md:inline">Buscar</span>
          <kbd className="pointer-events-none hidden rounded border border-border bg-muted px-1.5 text-[10px] font-medium text-muted-foreground md:inline">⌘K</kbd>
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Alternar tema do CRM"
          className="crm-touch"
          disabled={!mounted}
          onClick={toggleTheme}
        >
          {mounted && resolvedTheme === "dark" ? <Sun /> : <Moon />}
        </Button>
        <Button asChild size="icon" variant="ghost" aria-label="Sair do CRM" className="crm-touch"><Link href="/"><ArrowLeft /></Link></Button>
      </div>
    </div>
  </nav>;
}
