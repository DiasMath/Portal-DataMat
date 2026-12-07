"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowUpRight, CalendarClock, CircleDollarSign, Goal, Inbox, TrendingUp } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCrmMetrics, useLeads, useLeadActivities } from "../../hooks/use-crm";
import { sellers } from "../../data/mock-leads";
import { stageLabels, stageLimits, stages } from "../../data/types";
import { useCrmStore } from "../../store/crm-store";
import { formatCurrency, formatDate, isOverdue } from "../../lib/format";
import { EmptyState } from "../shared/EmptyState";

export function DashboardOverview() {
  const leads = useLeads();
  const metrics = useCrmMetrics();
  const activities = useLeadActivities();
  const router = useRouter();
  const filters = useCrmStore((state) => state.filters);
  const setFilters = useCrmStore((state) => state.setFilters);
  const openLead = useCrmStore((state) => state.openLead);

  const funnel = useMemo(() => stages.slice(0, 5).map((stage) => {
    const stageLeads = leads.filter((lead) => lead.stage === stage);
    return { stage, label: stageLabels[stage], count: stageLeads.length, value: stageLeads.reduce((sum, lead) => sum + lead.mrr, 0) };
  }), [leads]);

  const attention = useMemo(() => leads.filter((lead) => isOverdue(lead.nextStepDate) || lead.daysInStage > stageLimits[lead.stage]).sort((a, b) => b.daysInStage - a.daysInStage).slice(0, 6), [leads]);

  const activityData = useMemo(() => {
    const days = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
    const byDay: Record<string, { calls: number; meetings: number; proposals: number }> = {};
    for (const d of days) byDay[d] = { calls: 0, meetings: 0, proposals: 0 };
    for (const act of activities) {
      const day = days[new Date(act.date).getDay()];
      if (!day || !byDay[day]) continue;
      if (act.type === "call") byDay[day].calls++;
      else if (act.type === "meeting") byDay[day].meetings++;
      else if (act.type === "email") byDay[day].proposals++;
    }
    return days.slice(0, 5).map((day) => ({ day, ...byDay[day] }));
  }, [activities]);

  const funnelWidths = ["w-full", "w-[87%]", "w-[74%]", "w-[61%]", "w-[48%]"];

  if (!leads.length) {
    return (
      <div className="space-y-7">
        <div><p className="text-sm font-medium text-crm-accent">Visão geral</p><h1 className="font-display text-3xl font-semibold">Bom dia, Marina.</h1></div>
        <EmptyState icon={Inbox} title="Nenhum lead cadastrado" description="Comece cadastrando seu primeiro prospect para ver o painel." action={{ label: "Cadastrar lead", onClick: () => router.push("/crm/cadastro") }} />
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div><p className="text-sm font-medium text-crm-accent">Visão geral</p><h1 className="font-display text-3xl font-semibold">Bom dia, Marina.</h1><p className="mt-1 text-sm text-muted-foreground">Seu mês comercial em uma leitura.</p></div>
        <div className="flex gap-2">
          <Select value={filters.seller} onValueChange={(seller) => setFilters({ seller })}><SelectTrigger className="w-44 bg-crm-surface"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Todos">Todos os vendedores</SelectItem>{sellers.map((seller) => <SelectItem key={seller} value={seller}>{seller}</SelectItem>)}</SelectContent></Select>
          <Select value={filters.period} onValueChange={(period) => setFilters({ period })}><SelectTrigger className="w-36 bg-crm-surface"><SelectValue /></SelectTrigger><SelectContent>{["Mês atual", "Trimestre", "Personalizado"].map((period) => <SelectItem key={period} value={period}>{period}</SelectItem>)}</SelectContent></Select>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={Goal} label="Meta do mês" value={`${formatCurrency(metrics.achieved)} / ${formatCurrency(metrics.target)}`} detail="Receita recorrente conquistada"><Progress value={(metrics.achieved / metrics.target) * 100} className="mt-4 h-1.5" /></Kpi>
        <Kpi icon={CircleDollarSign} label="Forecast ponderado" value={formatCurrency(metrics.forecast)} detail="Potencial ajustado pela fase" />
        <button className="crm-card crm-card-alert p-5 text-left" onClick={() => { setFilters({ stagnantOnly: true }); router.push("/crm/planilha"); }}>
          <div className="flex items-center justify-between"><AlertTriangle className="size-5 text-crm-accent" /><ArrowUpRight className="size-4 text-muted-foreground" /></div>
          <p className="mt-6 text-sm text-muted-foreground">Leads estagnados</p><p className="mt-1 font-display text-3xl font-bold text-crm-accent">{metrics.stagnant}</p><p className="mt-2 text-xs text-muted-foreground">Precisam de uma próxima ação</p>
        </button>
        <Kpi icon={TrendingUp} label="Taxa de conversão" value={`${Math.round(metrics.conversion * 100)}%`} detail="Fechados no período" />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="crm-card p-5">
          <header><h2 className="font-display text-lg font-semibold">Funil por fase</h2><p className="mt-1 text-xs text-muted-foreground">Volume e MRR no funil ativo</p></header>
          <div className="mt-6 space-y-4">{funnel.map((item, index) => <div key={item.stage}><div className="mb-1.5 flex justify-between text-xs"><span>{item.label} · {item.count}</span><span className="font-semibold">{formatCurrency(item.value)}</span></div><div className="h-2 rounded-full bg-muted"><div className={`h-full rounded-full bg-foreground/70 ${funnelWidths[index] ?? "w-full"}`} /></div></div>)}</div>
        </section>
        <section className="crm-card p-5">
          <header><h2 className="font-display text-lg font-semibold">Atividade da semana</h2><p className="mt-1 text-xs text-muted-foreground">Ligações, reuniões e propostas</p></header>
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%"><BarChart data={activityData}><CartesianGrid vertical={false} stroke="var(--border)" /><XAxis dataKey="day" axisLine={false} tickLine={false} fontSize={12} /><Tooltip contentStyle={{ borderRadius: 8, borderColor: "var(--border)", background: "var(--crm-surface)" }} /><Bar dataKey="calls" name="Ligações" fill="var(--foreground)" radius={[4,4,0,0]} /><Bar dataKey="meetings" name="Reuniões" fill="var(--muted-foreground)" radius={[4,4,0,0]} /><Bar dataKey="proposals" name="Propostas" fill="var(--crm-accent)" radius={[4,4,0,0]} /></BarChart></ResponsiveContainer>
          </div>
        </section>
      </div>

      {attention.length > 0 && (
        <section className="crm-card overflow-hidden">
          <header className="flex items-end justify-between border-b border-border p-5"><div><h2 className="font-display text-lg font-semibold">Precisa de atenção</h2><p className="mt-1 text-xs text-muted-foreground">Ordenado por urgência</p></div><span className="text-xs text-muted-foreground">{attention.length} itens</span></header>
          <div className="divide-y divide-border">{attention.map((lead) => <button key={lead.id} className="grid w-full gap-2 p-4 text-left transition-colors hover:bg-muted/40 sm:grid-cols-[1fr_180px_140px] sm:items-center" onClick={() => openLead(lead.id)}><div><p className="font-display text-sm font-semibold">{lead.company}</p><p className="mt-1 text-xs text-muted-foreground">{lead.nextStep}</p></div><span className={isOverdue(lead.nextStepDate) ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}><CalendarClock className="mr-1 inline size-3" />{formatDate(lead.nextStepDate)}</span><span className={lead.daysInStage > stageLimits[lead.stage] ? "text-xs font-semibold text-crm-accent" : "text-xs text-muted-foreground"}>{lead.daysInStage} dias em {stageLabels[lead.stage]}</span></button>)}</div>
        </section>
      )}
    </div>
  );
}

function Kpi({ icon: Icon, label, value, detail, children }: { icon: typeof Goal; label: string; value: string; detail: string; children?: React.ReactNode }) {
  return <section className="crm-card p-5"><Icon className="size-5 text-muted-foreground" /><p className="mt-6 text-sm text-muted-foreground">{label}</p><p className="mt-1 font-display text-2xl font-bold">{value}</p><p className="mt-2 text-xs text-muted-foreground">{detail}</p>{children}</section>;
}
