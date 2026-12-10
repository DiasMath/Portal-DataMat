import { useMemo } from "react";
import { useCrmStore } from "../store/crm-store";
import { stageLimits, stageProbability } from "../data/types";

export function useLeads() {
  const leads = useCrmStore((state) => state.leads);
  const filters = useCrmStore((state) => state.filters);
  return useMemo(() => leads.filter((lead) => {
    if (filters.archivedOnly) return lead.archived === true;
    if (lead.archived) return false;
    if (filters.seller !== "Todos" && lead.owner !== filters.seller) return false;
    if (filters.service !== "Todos" && lead.service !== filters.service) return false;
    if (filters.pain !== "Todas" && !lead.pains.includes(filters.pain)) return false;
    if (filters.stagnantOnly && lead.daysInStage <= stageLimits[lead.stage]) return false;
    if (filters.search && !`${lead.company} ${lead.cnpj} ${lead.contact} ${lead.opportunityId} ${lead.segment}`.toLowerCase().includes(filters.search.toLowerCase())) return false;
    return true;
  }), [leads, filters]);
}

export function useLeadActivities(leadId?: string) {
  const activities = useCrmStore((state) => state.activities);
  return useMemo(() => activities.filter((activity) => !leadId || activity.leadId === leadId).sort((a, b) => b.date.localeCompare(a.date)), [activities, leadId]);
}

export function useCrmMetrics() {
  const leads = useCrmStore((state) => state.leads);
  return useMemo(() => {
    const active = leads.filter((lead) => !lead.archived);
    const won = active.filter((lead) => lead.stage === "won");
    const lost = active.filter((lead) => lead.stage === "lost");
    return {
      target: 68000,
      achieved: won.reduce((sum, lead) => sum + lead.mrr, 0),
      forecast: active.reduce((sum, lead) => sum + lead.mrr * stageProbability[lead.stage], 0),
      stagnant: active.filter((lead) => lead.daysInStage > stageLimits[lead.stage]).length,
      conversion: won.length + lost.length ? won.length / (won.length + lost.length) : 0,
    };
  }, [leads]);
}
