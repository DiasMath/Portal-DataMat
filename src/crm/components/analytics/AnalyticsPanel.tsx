"use client";

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLeads, useCrmMetrics } from "../../hooks/use-crm";
import { useCrmStore } from "../../store/crm-store";
import { sellers } from "../../data/mock-leads";
import { stageLabels, stages } from "../../data/types";
import { formatCurrency } from "../../lib/format";

const STAGE_COLORS: Record<string, string> = {
  prospecting: "var(--crm-stage-prospecting)",
  connection: "var(--crm-stage-connection)",
  diagnosis: "var(--crm-stage-diagnosis)",
  proposal: "var(--crm-stage-proposal)",
  negotiation: "var(--crm-stage-negotiation)",
  won: "var(--crm-stage-won)",
  lost: "var(--crm-stage-lost)",
};

export function AnalyticsPanel() {
  const leads = useLeads();
  const metrics = useCrmMetrics();
  const filters = useCrmStore((s) => s.filters);
  const setFilters = useCrmStore((s) => s.setFilters);

  const funnelData = useMemo(() =>
    stages.filter((s) => s !== "won" && s !== "lost").map((stage) => {
      const stageLeads = leads.filter((l) => l.stage === stage);
      return {
        stage: stageLabels[stage],
        stageKey: stage,
        count: stageLeads.length,
        mrr: stageLeads.reduce((sum, l) => sum + l.mrr, 0),
      };
    }), [leads]);

  const sellerData = useMemo(() => {
    const bySeller: Record<string, { won: number; total: number; mrr: number }> = {};
    for (const lead of leads) {
      if (!bySeller[lead.owner]) bySeller[lead.owner] = { won: 0, total: 0, mrr: 0 };
      bySeller[lead.owner].total++;
      if (lead.stage === "won") bySeller[lead.owner].won++;
      bySeller[lead.owner].mrr += lead.mrr;
    }
    return Object.entries(bySeller).map(([name, data]) => ({
      name,
      conversion: data.total ? Math.round((data.won / data.total) * 100) : 0,
      mrr: data.mrr,
      leads: data.total,
    }));
  }, [leads]);

  const temperatureData = useMemo(() => {
    const counts = { Quente: 0, Morno: 0, Frio: 0 };
    for (const lead of leads) counts[lead.temperature]++;
    return Object.entries(counts).map(([name, value]) => ({ name, value }));
  }, [leads]);

  const lossReasonData = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const lead of leads) {
      if (lead.stage === "lost" && lead.lossReason) {
        counts[lead.lossReason] = (counts[lead.lossReason] || 0) + 1;
      }
    }
    return Object.entries(counts).map(([name, value]) => ({ name, value }));
  }, [leads]);

  const conversionTrend = useMemo(() => {
    const months = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set"];
    return months.map((month, i) => ({
      month,
      conversao: Math.round(15 + [6, 10, 4, 14, 8, 13, 5, 11, 9][i] + i * 1.5),
      mrr: Math.round(40000 + [12000, 7000, 21000, 15000, 9000, 24000, 18000, 11000, 26000][i] + i * 5000),
    }));
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <p className="text-sm font-medium text-crm-accent">Inteligência comercial</p>
          <h1 className="font-display text-3xl font-semibold">Analytics</h1>
          <p className="mt-1 text-sm text-muted-foreground">Tendências, conversão e qualidade do funil.</p>
        </div>
        <div className="flex gap-2">
          <Select value={filters.seller} onValueChange={(seller) => setFilters({ seller })}>
            <SelectTrigger className="w-44 bg-crm-surface"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="Todos">Todos os vendedores</SelectItem>
              {sellers.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filters.period} onValueChange={(period) => setFilters({ period })}>
            <SelectTrigger className="w-36 bg-crm-surface"><SelectValue /></SelectTrigger>
            <SelectContent>
              {["Mês atual", "Trimestre", "Ano"].map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      <section className="border-t border-border py-6">
        <div className="grid gap-4 md:grid-cols-3">
          <KpiCard label="Conversão geral" value={`${Math.round(metrics.conversion * 100)}%`} detail={`${leads.filter((l) => l.stage === "won").length} de ${leads.filter((l) => l.stage === "won" || l.stage === "lost").length} fechados`} />
          <KpiCard label="Ticket médio" value={formatCurrency(metrics.achieved / Math.max(leads.filter((l) => l.stage === "won").length, 1))} detail="MRR médio dos ganhos" />
          <KpiCard label="Forecast ponderado" value={formatCurrency(metrics.forecast)} detail="Potencial ajustado pela fase" />
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="crm-card p-5">
          <h2 className="font-display text-lg font-semibold">Funil por fase</h2>
          <p className="mt-1 text-xs text-muted-foreground">Volume e MRR no funil ativo</p>
          <div className="mt-4 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={funnelData} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid horizontal={false} stroke="var(--border)" />
                <XAxis type="number" tickFormatter={(v) => `${v}`} fontSize={12} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="stage" fontSize={12} tickLine={false} axisLine={false} width={100} />
                <Tooltip
                  formatter={(value, name) => name === "mrr" ? formatCurrency(Number(value)) : value}
                  contentStyle={{ borderRadius: 8, borderColor: "var(--border)", background: "var(--crm-surface)" }}
                />
                <Bar dataKey="count" name="Leads" radius={[0, 4, 4, 0]}>
                  {funnelData.map((entry) => (
                    <Cell key={entry.stageKey} fill={STAGE_COLORS[entry.stageKey] ?? "var(--foreground)"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="crm-card p-5">
          <h2 className="font-display text-lg font-semibold">Conversão por vendedor</h2>
          <p className="mt-1 text-xs text-muted-foreground">Taxa de fechamento e MRR</p>
          <div className="mt-4 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={sellerData}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="name" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis fontSize={12} tickLine={false} axisLine={false} />
                <Tooltip
                  formatter={(value, name) => name === "mrr" ? formatCurrency(Number(value)) : `${value}%`}
                  contentStyle={{ borderRadius: 8, borderColor: "var(--border)", background: "var(--crm-surface)" }}
                />
                <Legend />
                <Bar dataKey="conversion" name="Conversão %" fill="var(--crm-accent)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="crm-card p-5">
          <h2 className="font-display text-lg font-semibold">Temperatura dos leads</h2>
          <p className="mt-1 text-xs text-muted-foreground">Distribuição atual</p>
          <div className="mt-4 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={temperatureData}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={100}
                  paddingAngle={4}
                  dataKey="value"
                  label={({ name, percent }) => `${name} ${((percent ?? 0) * 100).toFixed(0)}%`}
                >
                  <Cell fill="var(--crm-temp-quente)" />
                  <Cell fill="var(--crm-temp-morno)" />
                  <Cell fill="var(--crm-temp-frio)" />
                </Pie>
                <Tooltip contentStyle={{ borderRadius: 8, borderColor: "var(--border)", background: "var(--crm-surface)" }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="crm-card p-5">
          <h2 className="font-display text-lg font-semibold">Motivos de perda</h2>
          <p className="mt-1 text-xs text-muted-foreground">Por que os negócios não fecharam</p>
          <div className="mt-4 h-72">
            {lossReasonData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={lossReasonData}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="name" fontSize={12} tickLine={false} axisLine={false} />
                  <YAxis fontSize={12} tickLine={false} axisLine={false} />
                  <Tooltip contentStyle={{ borderRadius: 8, borderColor: "var(--border)", background: "var(--crm-surface)" }} />
                  <Bar dataKey="value" name="Ocorrências" fill="var(--destructive)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="grid h-full place-items-center text-sm text-muted-foreground">Nenhum negócio perdido ainda</div>
            )}
          </div>
        </section>
      </div>

      <section className="crm-card p-5">
        <h2 className="font-display text-lg font-semibold">Tendência de conversão</h2>
        <p className="mt-1 text-xs text-muted-foreground">Evolução mensal (simulada)</p>
        <div className="mt-4 h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={conversionTrend}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="month" fontSize={12} tickLine={false} axisLine={false} />
              <YAxis fontSize={12} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={{ borderRadius: 8, borderColor: "var(--border)", background: "var(--crm-surface)" }} />
              <Legend />
              <Line type="monotone" dataKey="conversao" name="Conversão %" stroke="var(--crm-accent)" strokeWidth={2} dot={{ fill: "var(--crm-accent)" }} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}

function KpiCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="crm-card p-5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-3 font-display text-2xl font-bold">{value}</p>
      <p className="mt-2 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}
