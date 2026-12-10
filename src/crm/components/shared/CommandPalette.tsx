"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import { Calculator, CalendarClock, FileText, LayoutDashboard, Plus, Search, TrendingUp } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useLeads } from "../../hooks/use-crm";
import { useCrmStore } from "../../store/crm-store";
import { formatCurrency } from "../../lib/format";
import { stageLabels } from "../../data/types";

const navItems = [
  { label: "Dashboard", icon: LayoutDashboard, href: "/crm/dashboard" },
  { label: "Cadastrar lead", icon: Plus, href: "/crm/cadastro" },
  { label: "Planilha", icon: FileText, href: "/crm/planilha" },
  { label: "Pipeline", icon: Calculator, href: "/crm/pipeline" },
  { label: "Analytics", icon: TrendingUp, href: "/crm/analytics" },
  { label: "Dia a Dia", icon: CalendarClock, href: "/crm/dia-a-dia" },
];

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const leads = useLeads();
  const openLead = useCrmStore((s) => s.openLead);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);

  const runAction = useCallback((action: () => void) => {
    setOpen(false);
    action();
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="overflow-hidden p-0">
        <Command className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]]:px-2 [&_[cmdk-input-wrapper]_svg]:size-5 [&_[cmdk-input]]:h-12 [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-3">
          <div className="flex items-center border-b border-border px-3">
            <Search className="mr-2 size-4 shrink-0 opacity-50" />
            <Command.Input placeholder="Buscar lead ou navegar…" className="flex h-11 w-full rounded-md bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground" />
          </div>
          <Command.List className="max-h-[300px] overflow-y-auto p-2">
            <Command.Empty className="py-6 text-center text-sm text-muted-foreground">Nenhum resultado encontrado.</Command.Empty>

            <Command.Group heading="Navegação">
              {navItems.map((item) => (
                <Command.Item key={item.href} value={`nav-${item.label}`} onSelect={() => runAction(() => router.push(item.href))} className="relative flex cursor-pointer select-none items-center gap-2 rounded-crm-sm px-crm-sm py-1.5 text-sm outline-none crm-focus aria-selected:bg-muted data-[selected]:bg-muted">
                  <item.icon className="size-4" />
                  {item.label}
                </Command.Item>
              ))}
            </Command.Group>

            <Command.Separator />

            <Command.Group heading="Leads">
              {leads.slice(0, 8).map((lead) => (
                <Command.Item key={lead.id} value={`lead-${lead.company} ${lead.contact} ${lead.opportunityId}`} onSelect={() => runAction(() => { openLead(lead.id); router.push("/crm/planilha"); })} className="relative flex cursor-pointer select-none items-center gap-2 rounded-crm-sm px-crm-sm py-1.5 text-sm outline-none crm-focus aria-selected:bg-muted data-[selected]:bg-muted">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{lead.company}</p>
                    <p className="truncate text-xs text-muted-foreground">{lead.contact} · {stageLabels[lead.stage]} · {formatCurrency(lead.mrr)}/mês</p>
                  </div>
                </Command.Item>
              ))}
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
