"use client";

import { CalendarDays, CheckCircle2, Clock3, Flame, Inbox, MessageCircle, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLeads } from "../../hooks/use-crm";
import { useCrmStore } from "../../store/crm-store";
import { sellers } from "../../data/mock-leads";
import { daysSince, formatCurrency, formatDate, isOverdue, today, whatsappUrl } from "../../lib/format";
import { stageLabels, type Lead } from "../../data/types";
import { EmptyState } from "../shared/EmptyState";
import type { LucideIcon } from "lucide-react";

const isToday = (value: string) => new Date(value).toDateString() === today.toDateString();

export function DayView() {
  const leads = useLeads().filter((lead) => lead.stage !== "won" && lead.stage !== "lost").sort((a, b) => a.nextStepDate.localeCompare(b.nextStepDate));
  const filters = useCrmStore((s) => s.filters);
  const setFilters = useCrmStore((s) => s.setFilters);
  const openLead = useCrmStore((s) => s.openLead);
  const follow = useCrmStore((s) => s.openFollowUp);
  const overdue = leads.filter((lead) => isOverdue(lead.nextStepDate) && !isToday(lead.nextStepDate));
  const todayItems = leads.filter((lead) => isToday(lead.nextStepDate));
  const upcoming = leads.filter((lead) => !isOverdue(lead.nextStepDate) && !isToday(lead.nextStepDate));
  const groups: { title: string; hint: string; items: Lead[]; Icon: LucideIcon; tone: string }[] = [
    { title: "Atrasados", hint: "Resolva antes de qualquer outra coisa", items: overdue, Icon: Clock3, tone: "text-destructive" },
    { title: "Para hoje", hint: "Compromissos do dia", items: todayItems, Icon: Sun, tone: "text-crm-accent" },
    { title: "Próximos dias", hint: "Já agendados", items: upcoming, Icon: CalendarDays, tone: "text-muted-foreground" },
  ];
  return <div className="mx-auto max-w-5xl space-y-6">
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div><p className="text-sm font-medium text-crm-accent">Central de atividades</p><h1 className="font-display text-3xl font-semibold">Dia a Dia</h1><p className="mt-1 text-sm text-muted-foreground">Prioridades de hoje, sem ruído.</p></div>
      <div className="flex flex-wrap gap-2">
        <Input className="w-48" placeholder="Buscar empresa" value={filters.search} onChange={(e) => setFilters({ search: e.target.value })} />
        <Select value={filters.seller} onValueChange={(seller) => setFilters({ seller })}><SelectTrigger className="w-48 bg-crm-surface"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Todos">Todos os closers</SelectItem>{sellers.map((seller) => <SelectItem key={seller} value={seller}>{seller}</SelectItem>)}</SelectContent></Select>
      </div>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      <Summary label="Atrasados" value={overdue.length} accent />
      <Summary label="Para hoje" value={todayItems.length} />
      <Summary label="Próximos dias" value={upcoming.length} />
    </div>
    {!leads.length ? <EmptyState icon={Inbox} title="Nenhum follow-up agendado" description="Registre interações nos prospects para aparecerem aqui." /> : groups.map(({ title, hint, items, Icon, tone }) => <section key={title} className="crm-card overflow-hidden">
      <header className="flex items-center gap-2 border-b border-border p-5"><Icon className={`size-4 ${tone}`} /><div><h2 className="font-display font-semibold">{title}</h2><p className="text-xs text-muted-foreground">{hint}</p></div><span className="ml-auto text-xs text-muted-foreground">{items.length}</span></header>
      <div className="divide-y divide-border">
        {items.map((lead) => <div key={lead.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <button className="min-w-0 flex-1 text-left" onClick={() => openLead(lead.id)}>
            <p className="flex flex-wrap items-center gap-2 font-display text-sm font-semibold">{lead.company}{lead.temperature === "Quente" && <Flame className="size-3 text-crm-accent" />}<span className="rounded-lg bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">{stageLabels[lead.stage]}</span></p>
            <p className="mt-1 text-xs text-muted-foreground">{lead.nextStep} · {formatDate(lead.nextStepDate)}</p>
            <p className="mt-1 text-xs text-muted-foreground">{lead.contact} · {lead.phone} · {formatCurrency(lead.mrr)}/mês · {daysSince(lead.lastInteraction)} dias sem contato</p>
          </button>
          <div className="flex gap-2"><Button size="sm" variant="ghost" onClick={() => window.open(whatsappUrl(lead.phone), "_blank", "noopener")}><MessageCircle />WhatsApp</Button><Button size="sm" variant="outline" onClick={() => follow(lead.id)}><CheckCircle2 />Registrar</Button></div>
        </div>)}
        {!items.length && <p className="p-5 text-sm text-muted-foreground">Nada por aqui.</p>}
      </div>
    </section>)}
  </div>;
}

function Summary({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return <div className={`crm-card p-4 ${accent && value > 0 ? "border-crm-accent/50" : ""}`}><p className="text-xs text-muted-foreground">{label}</p><p className={`mt-1 font-display text-2xl font-semibold ${accent && value > 0 ? "text-crm-accent" : ""}`}>{value}</p></div>;
}
