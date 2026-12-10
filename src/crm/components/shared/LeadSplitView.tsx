"use client";

import Link from "next/link";
import { Archive, CalendarClock, MessageCircle, Pencil, Phone, Video, Mail, StickyNote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useCrmStore } from "../../store/crm-store";
import { useLeadActivities } from "../../hooks/use-crm";
import { daysSince, formatCurrency, formatDateTime, whatsappUrl } from "../../lib/format";
import { StageBadge } from "./StageBadge";

const activityIcons = { call: Phone, meeting: Video, email: Mail, note: StickyNote, stage: CalendarClock };

export function LeadSplitView() {
  const selectedId = useCrmStore((state) => state.selectedLeadId);
  const lead = useCrmStore((state) => state.leads.find((item) => item.id === selectedId));
  const openLead = useCrmStore((state) => state.openLead);
  const updateLead = useCrmStore((state) => state.updateLead);
  const archive = useCrmStore((state) => state.archiveLeads);
  const openFollowUp = useCrmStore((state) => state.openFollowUp);
  const activities = useLeadActivities(selectedId ?? undefined);
  if (!lead) return null;
  return <Sheet open onOpenChange={(open) => !open && openLead(null)}><SheetContent className="crm-glass w-full overflow-y-auto p-0 sm:max-w-[42vw]">
    <SheetHeader className="border-b border-border/70 p-6 pr-14 text-left"><div className="flex flex-wrap items-center gap-2"><SheetTitle className="font-display text-2xl">{lead.company}</SheetTitle><StageBadge stage={lead.stage} /></div><SheetDescription>{lead.contact} · {lead.role}</SheetDescription><div className="flex flex-wrap gap-2 pt-3"><Button size="sm" variant="outline" onClick={() => window.open(whatsappUrl(lead.phone), "_blank", "noopener")}><MessageCircle />WhatsApp</Button><Button asChild size="sm" variant="outline"><Link href={`/crm/cadastro/${lead.id}`} onClick={() => openLead(null)}><Pencil />Editar cadastro</Link></Button><Button size="sm" variant="ghost" onClick={() => archive([lead.id])}><Archive />Arquivar</Button></div></SheetHeader>
    <div className="grid gap-8 p-6 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]"><section><h3 className="mb-4 font-display font-semibold">Cadastro resumido</h3><div className="space-y-4"><Field label="Empresa" value={lead.company} onChange={(company) => updateLead(lead.id, { company })} /><Field label="Contato" value={lead.contact} onChange={(contact) => updateLead(lead.id, { contact })} /><Field label="Telefone" value={lead.phone} onChange={(phone) => updateLead(lead.id, { phone })} /><Field label="E-mail" value={lead.email} onChange={(email) => updateLead(lead.id, { email })} /><div className="grid grid-cols-2 gap-3"><Field label="MRR" value={String(lead.mrr)} onChange={(mrr) => updateLead(lead.id, { mrr: Number(mrr) })} /><div className="rounded-lg bg-muted p-3"><span className="text-xs text-muted-foreground">TCV</span><p className="mt-1 font-semibold">{formatCurrency(lead.mrr * lead.months)}</p></div></div><dl className="grid grid-cols-2 gap-3 rounded-xl border border-border/70 p-3 text-xs">{[["ID", lead.opportunityId], ["Segmento", lead.segment], ["Porte", lead.companySize], ["Origem", lead.leadSource], ["Tipo", lead.opportunityType], ["Dor principal", lead.mainPain], ["SDR", lead.sdr], ["Closer", lead.owner], ["Temperatura", lead.temperature], ["Dias sem contato", `${daysSince(lead.lastInteraction)} dias`], ["Dias na fase", `${lead.daysInStage} dias`], ["Status do contrato", lead.contractStatus]].map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="mt-0.5 font-medium">{value}</dd></div>)}</dl></div></section>
      <section><div className="mb-4 flex items-center justify-between"><h3 className="font-display font-semibold">Timeline</h3><Button size="sm" onClick={() => openFollowUp(lead.id)} className="bg-crm-accent text-crm-accent-foreground hover:bg-crm-accent/90">Registrar interação</Button></div><div className="space-y-5 border-l border-border pl-5">{activities.map((activity) => { const Icon = activityIcons[activity.type]; return <div key={activity.id} className="relative"><span className="absolute -left-[30px] top-0 grid size-5 place-items-center rounded-full bg-muted"><Icon className="size-3" /></span><p className="text-sm font-medium">{activity.summary}</p><p className="mt-1 text-xs text-muted-foreground">{formatDateTime(activity.date)}</p>{activity.nextStep && <p className="mt-2 rounded-lg bg-muted p-2 text-xs">Próximo: {activity.nextStep}</p>}</div>; })}</div></section></div>
  </SheetContent></Sheet>;
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) { return <label className="block"><span className="mb-1 block text-xs text-muted-foreground">{label}</span><Input value={value} onChange={(e) => onChange(e.target.value)} /></label>; }
