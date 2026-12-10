import { create } from "zustand";
import { persist } from "zustand/middleware";
import { mockActivities, mockLeads } from "../data/mock-leads";
import type { Activity, Lead, LossReason, PipelineStage } from "../data/types";

type Filters = { seller: string; service: string; pain: string; period: string; search: string; stagnantOnly: boolean; archivedOnly: boolean };
type PendingClose = { leadId: string; target: "won" | "lost" } | null;

function filtersEqual(a: Filters, b: Filters): boolean {
  return a.seller === b.seller && a.service === b.service && a.pain === b.pain && a.period === b.period && a.search === b.search && a.stagnantOnly === b.stagnantOnly && a.archivedOnly === b.archivedOnly;
}

interface CrmState {
  leads: Lead[];
  activities: Activity[];
  filters: Filters;
  selectedLeadId: string | null;
  followUpLeadId: string | null;
  pendingClose: PendingClose;
  updateLead: (id: string, patch: Partial<Lead>) => void;
  moveLead: (id: string, stage: PipelineStage) => void;
  requestMove: (id: string, stage: PipelineStage) => void;
  confirmClose: (reason?: LossReason, financials?: { mrr: number; months: number }) => void;
  cancelClose: () => void;
  addActivity: (activity: Omit<Activity, "id">) => void;
  setFilters: (patch: Partial<Filters>) => void;
  clearFilters: () => void;
  openLead: (id: string | null) => void;
  openFollowUp: (id: string | null) => void;
  archiveLeads: (ids: string[]) => void;
  assignLeads: (ids: string[], owner: string) => void;
}

const defaultFilters: Filters = { seller: "Todos", service: "Todos", pain: "Todas", period: "Mês atual", search: "", stagnantOnly: false, archivedOnly: false };

export const useCrmStore = create<CrmState>()(
  persist(
    (set, get) => ({
      leads: mockLeads,
      activities: mockActivities,
      filters: defaultFilters,
      selectedLeadId: null,
      followUpLeadId: null,
      pendingClose: null,
      updateLead: (id, patch) => set((state) => ({ leads: state.leads.map((lead) => lead.id === id ? { ...lead, ...patch } : lead) })),
      moveLead: (id, stage) => set((state) => ({ leads: state.leads.map((lead) => lead.id === id ? { ...lead, stage, daysInStage: 0, stageEnteredAt: new Date().toISOString() } : lead) })),
      requestMove: (id, stage) => stage === "won" || stage === "lost" ? set({ pendingClose: { leadId: id, target: stage } }) : get().moveLead(id, stage),
      confirmClose: (reason, financials) => set((state) => {
        if (!state.pendingClose) return state;
        const { leadId, target } = state.pendingClose;
        const lead = state.leads.find((item) => item.id === leadId);
        if (!lead) return { pendingClose: null };
        const nextLead: Lead = { ...lead, stage: target, daysInStage: 0, stageEnteredAt: new Date().toISOString(), closeDate: new Date().toISOString(), contractStatus: target === "won" ? "Ativo" : "Não aplicável", ...(reason ? { lossReason: reason } : {}), ...financials };
        const activity: Activity = { id: `activity-${Date.now()}`, leadId, type: "stage", date: new Date().toISOString(), summary: target === "won" ? "Negócio fechado como ganho" : `Negócio fechado como perdido — ${reason}` };
        return { leads: state.leads.map((item) => item.id === leadId ? nextLead : item), activities: [activity, ...state.activities], pendingClose: null };
      }),

      cancelClose: () => set({ pendingClose: null }),
      addActivity: (activity) => set((state) => ({
        activities: [{ ...activity, id: `activity-${Date.now()}` }, ...state.activities],
        leads: state.leads.map((lead) => lead.id === activity.leadId ? { ...lead, lastInteraction: activity.date, nextStep: activity.nextStep ?? lead.nextStep, nextStepDate: activity.nextStepDate ?? lead.nextStepDate } : lead),
        followUpLeadId: null,
      })),
      setFilters: (patch) => set((state) => {
        const next = { ...state.filters, ...patch };
        if (filtersEqual(state.filters, next)) return state;
        return { filters: next };
      }),
      clearFilters: () => set({ filters: defaultFilters }),
      openLead: (selectedLeadId) => set({ selectedLeadId }),
      openFollowUp: (followUpLeadId) => set({ followUpLeadId }),
      archiveLeads: (ids) => set((state) => ({ leads: state.leads.map((lead) => ids.includes(lead.id) ? { ...lead, archived: true } : lead), selectedLeadId: null })),
      assignLeads: (ids, owner) => set((state) => ({ leads: state.leads.map((lead) => ids.includes(lead.id) ? { ...lead, owner, ownerInitials: owner.split(" ").map((part) => part[0]).join("").slice(0, 2) } : lead) })),
    }),
    {
      name: "crm-filters",
      partialize: (state) => ({ filters: state.filters }),
    }
  )
);
