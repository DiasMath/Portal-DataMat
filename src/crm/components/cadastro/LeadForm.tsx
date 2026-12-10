"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Copy, MessageCircle, Search, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { painOptions, sdrList, sellers, serviceOptions, lossReasons } from "../../data/mock-leads";
import type { ContractStatus, Lead, Temperature } from "../../data/types";
import { companySizeOptions, competitorOptions, contractStatusOptions, leadSourceOptions, opportunityTypeOptions, segmentOptions, stageLabels, temperatureOptions } from "../../data/types";
import { useCrmStore } from "../../store/crm-store";
import { useLeadActivities } from "../../hooks/use-crm";
import { daysSince, formatCurrency, formatDate, formatDateTime, fromInputDate, toInputDate, whatsappUrl } from "../../lib/format";
import { StageBadge } from "../shared/StageBadge";
import { cn } from "@/lib/utils";

const sections = [
  ["identificacao", "Identificação", "Durante a ligação"],
  ["contato", "Contato", "Durante a ligação"],
  ["qualificacao", "Qualificação", "Durante a ligação"],
  ["diagnostico", "Diagnóstico", "Durante a ligação"],
  ["comercial", "Comercial", "Depois da ligação"],
  ["acompanhamento", "Acompanhamento", "Depois da ligação"],
  ["timeline", "Timeline", "Depois da ligação"],
] as const;
const sectionIds: string[] = sections.map(([id]) => id);

export function LeadForm({ leadId }: { leadId?: string }) {
  const existing = useCrmStore((state) => state.leads.find((lead) => lead.id === leadId));
  const updateLead = useCrmStore((state) => state.updateLead);
  const leads = useCrmStore((state) => state.leads);
  const openFollowUp = useCrmStore((state) => state.openFollowUp);
  const router = useRouter();
  const [lead, setLead] = useState<Lead>(existing ?? blankLead());
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [scopeOpen, setScopeOpen] = useState(false);
  const [cnpjLoading, setCnpjLoading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activities = useLeadActivities(existing?.id);
  useEffect(() => {
    if (!existing) return;
    const frame = requestAnimationFrame(() => setLead(existing));
    return () => cancelAnimationFrame(frame);
  }, [existing]);
  useEffect(() => { const shortcut = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); openFollowUp(lead.id); } }; window.addEventListener("keydown", shortcut); return () => window.removeEventListener("keydown", shortcut); }, [lead.id, openFollowUp]);
  const save = (patch: Partial<Lead>, immediate = false) => {
    const next = { ...lead, ...patch };
    setLead(next); setSaveState("saving");
    if (timer.current) clearTimeout(timer.current);
    const commit = () => {
      try {
        updateLead(next.id, next);
        setSaveState("saved");
      } catch {
        setSaveState("error");
        toast.error("Não foi possível salvar. Tentando novamente…");
        timer.current = setTimeout(() => {
          try { updateLead(next.id, next); setSaveState("saved"); } catch { setSaveState("error"); }
        }, 2000);
      }
    };
    if (!existing && !leads.some((item) => item.id === next.id)) {
      useCrmStore.setState((state) => ({ leads: [next, ...state.leads] }));
      router.replace(`/crm/cadastro/${next.id}`);
      setSaveState("saved");
    } else timer.current = setTimeout(commit, immediate ? 10 : 800);
  };
  const autofill = () => { if (lead.cnpj.replace(/\D/g, "").length < 14) return; setCnpjLoading(true); setTimeout(() => { save({ legalName: lead.legalName || `${lead.company || "Empresa"} Tecnologia Ltda.`, company: lead.company || "Nova Empresa", segment: lead.segment || segmentOptions[0]!, companySize: lead.companySize || companySizeOptions[2]! }, true); setCnpjLoading(false); toast.success("Dados encontrados para este CNPJ"); }, 700); };
  const onSimpleKey = (event: React.KeyboardEvent<HTMLInputElement>) => { if (event.key === "Enter") { event.preventDefault(); const fields = [...document.querySelectorAll<HTMLElement>("input, textarea, button")].filter((el) => !el.hasAttribute("disabled")); fields[fields.indexOf(event.currentTarget) + 1]?.focus(); } };
  const tcv = lead.mrr * lead.months;
  const [activeSection, setActiveSection] = useState(0);
  const observeSections = useCallback(() => {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          const idx = sectionIds.indexOf(entry.target.id);
          if (idx >= 0) setActiveSection(idx);
        }
      });
    }, { rootMargin: "-20% 0px -60% 0px" });
    sectionIds.forEach((id) => { const el = document.getElementById(id); if (el) observer.observe(el); });
    return () => observer.disconnect();
  }, []);
  useEffect(() => { const cleanup = observeSections(); return cleanup; }, [observeSections]);
  const completion = useMemo(() => {
    const checks = [
      { label: "Empresa", done: !!lead.company.trim() },
      { label: "Contato", done: !!lead.contact.trim() },
      { label: "Telefone", done: !!lead.phone.trim() },
      { label: "Serviço", done: !!lead.service },
      { label: "Dor principal", done: !!lead.mainPain },
      { label: "MRR", done: lead.mrr > 0 },
    ];
    const done = checks.filter((c) => c.done).length;
    return { checks, done, total: checks.length, percent: Math.round((done / checks.length) * 100) };
  }, [lead]);
  return <div className="mx-auto max-w-6xl"><div className="grid gap-8 lg:grid-cols-[200px_minmax(0,760px)] lg:justify-center"><aside className="hidden lg:block"><nav className="sticky top-36 space-y-1">{sections.map(([id, label, phase], index) => <a key={id} href={`#${id}`} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground crm-focus"><span className="text-xs">0{index + 1}</span><span><span className="block">{label}</span><span className="block text-[10px] uppercase tracking-wide opacity-70">{phase}</span></span></a>)}</nav></aside><div>
    <header className="sticky top-16 md:top-[124px] z-crm-sticky -mx-2 mb-6 rounded-2xl border border-border/70 bg-crm-background p-4"><div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><div className="flex items-center gap-1"><Input aria-label="Nome da empresa" value={lead.company} onKeyDown={onSimpleKey} onChange={(e) => save({ company: e.target.value })} className="h-auto border-0 bg-transparent p-0 font-display text-2xl font-semibold shadow-none focus-visible:ring-0" /><span className="text-destructive">*</span></div><div className="mt-2 flex flex-wrap items-center gap-2"><StageBadge stage={lead.stage} /><span className="rounded-lg border border-border px-2 py-0.5 text-[10px] font-semibold">{lead.opportunityId}</span><TemperatureBadge value={lead.temperature} /><span className={cn("text-xs text-muted-foreground", saveState === "error" && "text-destructive")}>{saveState === "saving" ? "Salvando…" : saveState === "error" ? "Não foi possível salvar — tentando novamente" : "Salvo às 14:32"}</span></div></div><Button className="bg-crm-accent text-crm-accent-foreground hover:bg-crm-accent/90" onClick={() => window.open(whatsappUrl(lead.phone), "_blank", "noopener")}><MessageCircle />WhatsApp</Button></div><div className="mt-3 lg:hidden"><Select onValueChange={(id) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" })}><SelectTrigger><ChevronDown /><SelectValue placeholder="Pular para…" /></SelectTrigger><SelectContent>{sections.map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent></Select><div className="mt-2 flex items-center gap-1.5">{sections.map(([, label], i) => <button key={i} onClick={() => document.getElementById(sectionIds[i])?.scrollIntoView({ behavior: "smooth" })} className={cn("h-1.5 flex-1 rounded-full transition-colors", i <= activeSection ? "bg-crm-accent" : "bg-border")} title={label} />)}</div><p className="mt-1 text-center text-[10px] text-muted-foreground">{activeSection + 1}/{sections.length} — {sections[activeSection][1]}</p></div></header>
    {lead.stage === "proposal" && <div className="mb-6 flex flex-col justify-between gap-4 rounded-2xl border border-crm-accent/40 bg-crm-accent/10 p-5 sm:flex-row sm:items-center"><div><p className="font-display font-semibold">Escopo sem jargões</p><p className="mt-1 text-sm text-muted-foreground">Transforme o diagnóstico em um texto claro para a proposta.</p></div><Button variant="outline" onClick={() => setScopeOpen(true)}><Sparkles />Gerar rascunho</Button></div>}
    <div className="space-y-6">
      <FormSection id="identificacao" number="01" title="Identificação" phase="Durante a ligação">
        <div className="mb-4 flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2 text-xs">
          <span className="font-medium text-muted-foreground">Preenchimento:</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-border"><div className="h-full rounded-full bg-crm-accent transition-all" style={{ width: `${completion.percent}%` }} /></div>
          <span className="font-semibold">{completion.done}/{completion.total}</span>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <ReadOnly label="ID da oportunidade" value={lead.opportunityId} />
          <ReadOnly label="Data de criação" value={formatDate(lead.createdAt)} />
          <label className="sm:col-span-2"><Label>CNPJ</Label><div className="flex gap-2"><Input value={lead.cnpj} onKeyDown={onSimpleKey} onChange={(e) => save({ cnpj: e.target.value })} onBlur={autofill} /><Button type="button" variant="outline" onClick={autofill} disabled={cnpjLoading}><Search />{cnpjLoading ? "Buscando…" : "Buscar"}</Button></div></label>
          <Field label="Razão social" value={lead.legalName} onKeyDown={onSimpleKey} onChange={(legalName) => save({ legalName })} />
          <Field label="Nome fantasia" value={lead.company} onKeyDown={onSimpleKey} onChange={(company) => save({ company })} />
          <Picker label="Segmento de mercado" value={lead.segment} options={segmentOptions} onChange={(segment) => save({ segment }, true)} />
          <Picker label="Porte da empresa" value={lead.companySize} options={companySizeOptions} onChange={(companySize) => save({ companySize }, true)} />
        </div>
      </FormSection>

      <FormSection id="contato" number="02" title="Contato" phase="Durante a ligação">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nome do contato" value={lead.contact} onKeyDown={onSimpleKey} onChange={(contact) => save({ contact })} required />
          <Field label="Cargo do contato" value={lead.role} onKeyDown={onSimpleKey} onChange={(role) => save({ role })} />
          <Field label="Telefone / WhatsApp" value={lead.phone} onKeyDown={onSimpleKey} onChange={(phone) => save({ phone })} required />
          <Field label="E-mail" value={lead.email} onKeyDown={onSimpleKey} onChange={(email) => save({ email })} />
        </div>
      </FormSection>

      <FormSection id="qualificacao" number="03" title="Qualificação" phase="Durante a ligação">
        <div className="grid gap-4 sm:grid-cols-2">
          <Picker label="Origem do lead" value={lead.leadSource} options={leadSourceOptions} onChange={(leadSource) => save({ leadSource }, true)} />
          <Picker label="Tipo de oportunidade" value={lead.opportunityType} options={opportunityTypeOptions} onChange={(opportunityType) => save({ opportunityType }, true)} />
          <Picker label="Serviço de interesse" value={lead.service} options={serviceOptions} onChange={(service) => save({ service }, true)} />
          <Picker label="Dor principal" value={lead.mainPain} options={painOptions} onChange={(mainPain) => save({ mainPain, pains: lead.pains.includes(mainPain) ? lead.pains : [mainPain, ...lead.pains] }, true)} />
          <Picker label="SDR responsável" value={lead.sdr} options={sdrList} onChange={(sdr) => save({ sdr }, true)} />
          <Picker label="Closer responsável" value={lead.owner} options={sellers} onChange={(owner) => save({ owner, ownerInitials: initials(owner) }, true)} />
          <div className="sm:col-span-2"><Label>Temperatura do lead</Label><div className="flex flex-wrap gap-2">{temperatureOptions.map((option) => <Button key={option} type="button" variant="outline" className={cn("rounded-lg", lead.temperature === option && "border-crm-accent bg-crm-accent/15")} onClick={() => save({ temperature: option }, true)}>{lead.temperature === option && <Check />}{option}</Button>)}</div></div>
        </div>
      </FormSection>

      <FormSection id="diagnostico" number="04" title="Diagnóstico" phase="Durante a ligação">
        <Label>Dores identificadas</Label>
        <div className="mb-5 flex flex-wrap gap-2">{painOptions.map((pain) => <Button key={pain} type="button" variant="outline" className={cn("rounded-lg", lead.pains.includes(pain) && "border-crm-accent bg-crm-accent/15")} onClick={() => save({ pains: lead.pains.includes(pain) ? lead.pains.filter((item) => item !== pain) : [...lead.pains, pain] }, true)}>{lead.pains.includes(pain) && <Check />}{pain}</Button>)}</div>
        <Label>Observações livres</Label>
        <Textarea value={lead.notes} placeholder="Contexto da conversa, quem decide, prazos, orçamento…" onChange={(e) => { save({ notes: e.target.value }); e.currentTarget.style.height = "auto"; e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`; }} className="min-h-28 resize-none" />
      </FormSection>

      <FormSection id="comercial" number="05" title="Comercial" phase="Depois da ligação">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Valor mensal (MRR)" type="number" value={String(lead.mrr)} onKeyDown={onSimpleKey} onChange={(value) => save({ mrr: Number(value) })} onBlur={() => save({}, true)} />
          <Field label="Meses de contrato estimados" type="number" value={String(lead.months)} onKeyDown={onSimpleKey} onChange={(value) => save({ months: Number(value) })} onBlur={() => save({}, true)} />
          <div className="rounded-lg border border-border bg-muted p-3"><span className="text-xs font-medium text-muted-foreground">TCV calculado</span><p className="mt-2 text-lg font-bold">{formatCurrency(tcv)}</p><span className="text-[10px] text-muted-foreground">MRR × {lead.months} meses</span></div>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Picker label="Concorrente envolvido" value={lead.competitor ?? "Nenhum"} options={competitorOptions} onChange={(competitor) => save({ competitor }, true)} />
          <Picker label="Status do contrato" value={lead.contractStatus} options={contractStatusOptions} onChange={(value) => save({ contractStatus: value as ContractStatus }, true)} />
          <DateField label="Data de fechamento" value={lead.closeDate} onChange={(closeDate) => save({ closeDate }, true)} />
          {lead.contractStatus === "Cancelado" && <DateField label="Data de cancelamento (churn)" value={lead.churnDate} onChange={(churnDate) => save({ churnDate }, true)} />}
          {lead.stage === "lost" && <Picker label="Motivo da perda" value={lead.lossReason ?? ""} options={[...lossReasons]} onChange={(value) => save({ lossReason: value as Lead["lossReason"] }, true)} />}
        </div>
      </FormSection>

      <FormSection id="acompanhamento" number="06" title="Acompanhamento" phase="Depois da ligação">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Próximo passo" value={lead.nextStep} onKeyDown={onSimpleKey} onChange={(nextStep) => save({ nextStep })} />
          <DateField label="Data do próximo passo" value={lead.nextStepDate} onChange={(nextStepDate) => save({ nextStepDate }, true)} />
          <ReadOnly label="Fase do funil" value={stageLabels[lead.stage]} />
          <ReadOnly label="Entrada na fase atual" value={formatDate(lead.stageEnteredAt)} />
          <ReadOnly label="Dias na fase atual" value={`${lead.daysInStage} dias`} />
          <ReadOnly label="Dias sem contato" value={`${daysSince(lead.lastInteraction)} dias`} />
        </div>
      </FormSection>

      <FormSection id="timeline" number="07" title="Timeline" phase="Depois da ligação" action={<Button onClick={() => openFollowUp(lead.id)} className="bg-crm-accent text-crm-accent-foreground hover:bg-crm-accent/90">Registrar interação</Button>}>
        <div className="space-y-5 border-l border-border pl-5">{activities.map((activity) => <div key={activity.id} className="relative"><span className="absolute -left-[25px] top-1 size-2 rounded-full bg-crm-accent" /><p className="text-sm font-medium">{activity.summary}</p><p className="mt-1 text-xs text-muted-foreground">{formatDateTime(activity.date)}</p>{activity.nextStep && <p className="mt-2 text-xs">Próximo passo: <strong>{activity.nextStep}</strong></p>}</div>)}{!activities.length && <p className="text-sm text-muted-foreground">Nenhuma interação registrada ainda.</p>}</div>
      </FormSection>
    </div>
  </div></div><Dialog open={scopeOpen} onOpenChange={setScopeOpen}><DialogContent className="rounded-2xl"><DialogHeader><DialogTitle>Rascunho de escopo</DialogTitle><DialogDescription>Texto gerado a partir do diagnóstico atual.</DialogDescription></DialogHeader><div className="rounded-xl bg-muted p-4 text-sm leading-7">A {lead.company} precisa resolver {lead.mainPain.toLowerCase()} e reduzir tarefas manuais. A proposta combina {lead.service.toLowerCase()} com uma implantação gradual, priorizando clareza operacional e decisões mais rápidas.</div><Button onClick={() => { navigator.clipboard?.writeText(`A ${lead.company} precisa resolver ${lead.mainPain.toLowerCase()}.`); toast.success("Rascunho copiado"); }}><Copy />Copiar texto</Button></DialogContent></Dialog></div>;
}

const initials = (name: string) => name.split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase();

function blankLead(): Lead {
  const now = new Date().toISOString();
  return {
    id: `lead-${Date.now()}`, opportunityId: `OPP-2026-${String(Date.now()).slice(-3)}`, company: "Novo prospect", legalName: "", cnpj: "",
    segment: segmentOptions[0]!, companySize: companySizeOptions[1]!, contact: "", role: "", phone: "", email: "",
    leadSource: leadSourceOptions[0]!, opportunityType: opportunityTypeOptions[0]!, service: "Consultoria de BI", mainPain: painOptions[0]!,
    pains: [], sdr: sdrList[0]!, owner: "Marina Costa", ownerInitials: "MC", temperature: "Morno", stage: "prospecting", stageEnteredAt: now,
    notes: "", mrr: 0, months: 12, daysInStage: 0, createdAt: now, lastInteraction: now, nextStep: "", nextStepDate: now,
    contractStatus: "Não aplicável",
  };
}

function TemperatureBadge({ value }: { value: Temperature }) { return <span className={cn("rounded-lg px-2 py-0.5 text-[10px] font-semibold", value === "Quente" ? "bg-crm-accent/20 text-foreground" : value === "Morno" ? "bg-secondary" : "bg-muted text-muted-foreground")}>{value}</span>; }
function Label({ children }: { children: React.ReactNode }) { return <span className="mb-1.5 block text-sm font-medium">{children}</span>; }
function Field({ label, value, onChange, type = "text", onBlur, onKeyDown, required }: { label: string; value: string; onChange: (value: string) => void; type?: string; onBlur?: () => void; onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void; required?: boolean }) { return <label><Label>{label}{required && <span className="ml-0.5 text-destructive">*</span>}</Label><Input type={type} value={value} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} onKeyDown={onKeyDown} /></label>; }
function DateField({ label, value, onChange }: { label: string; value?: string | undefined; onChange: (value: string) => void }) { return <label><Label>{label}</Label><Input type="date" value={toInputDate(value)} onChange={(e) => onChange(fromInputDate(e.target.value))} /></label>; }
function ReadOnly({ label, value }: { label: string; value: string }) { return <div className="rounded-lg border border-dashed border-border bg-muted/40 p-3"><span className="text-xs text-muted-foreground">{label}</span><p className="mt-1 text-sm font-medium">{value}</p></div>; }
function Picker({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) { return <div><Label>{label}</Label><Select {...(value ? { value } : {})} onValueChange={onChange}><SelectTrigger><SelectValue placeholder="Selecionar" /></SelectTrigger><SelectContent>{options.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent></Select></div>; }
function FormSection({ id, number, title, phase, action, children }: { id: string; number: string; title: string; phase?: string; action?: React.ReactNode; children: React.ReactNode }) { return <section id={id} className="crm-card scroll-mt-52 p-5 sm:p-7"><header className="mb-6 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-3"><span className="text-xs font-semibold text-muted-foreground">{number}</span><h2 className="font-display text-xl font-semibold">{title}</h2>{phase && <span className="rounded-lg bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">{phase}</span>}</div>{action}</header>{children}</section>; }
