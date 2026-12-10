"use client";

import { useMemo, useRef, useState } from "react";
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCorners, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Archive, CalendarDays, GripVertical, Inbox, MessageCircle, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useLeads } from "../../hooks/use-crm";
import { serviceOptions, painOptions, sellers } from "../../data/mock-leads";
import { stageLabels, stageLimits, stages, type Lead, type PipelineStage } from "../../data/types";
import { useCrmStore } from "../../store/crm-store";
import { formatCurrency, formatDate, isOverdue, whatsappUrl } from "../../lib/format";
import { EmptyState } from "../shared/EmptyState";
import { cn } from "@/lib/utils";

type Sort = "stagnant" | "value" | "created" | "alphabetical";

export function PipelineBoard() {
  const leads = useLeads();
  const filters = useCrmStore((state) => state.filters);
  const setFilters = useCrmStore((state) => state.setFilters);
  const requestMove = useCrmStore((state) => state.requestMove);
  const [sort, setSort] = useState<Sort>("stagnant");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [mobileStage, setMobileStage] = useState<PipelineStage>("prospecting");
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const sorted = useMemo(() => [...leads].sort((a, b) => sort === "value" ? b.mrr - a.mrr : sort === "created" ? b.createdAt.localeCompare(a.createdAt) : sort === "alphabetical" ? a.company.localeCompare(b.company) : b.daysInStage - a.daysInStage), [leads, sort]);
  const active = leads.find((lead) => lead.id === activeId);
  const onEnd = ({ active: dragged, over }: DragEndEvent) => {
    setActiveId(null);
    if (!over) return;
    const target = String(over.id).replace("stage-", "") as PipelineStage;
    const lead = leads.find((item) => item.id === dragged.id);
    if (lead && stages.includes(target) && lead.stage !== target) {
      const prevStage = lead.stage;
      requestMove(lead.id, target);
      toast(`Movido para ${stageLabels[target]}`, {
        action: { label: "Desfazer", onClick: () => useCrmStore.getState().moveLead(lead.id, prevStage) },
      });
    }
  };
  const touchStartX = useRef(0);
  const handleTouchStart = (e: React.TouchEvent) => { touchStartX.current = e.touches[0].clientX; };
  const handleTouchEnd = (e: React.TouchEvent) => {
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    if (Math.abs(dx) < 50) return;
    const idx = stages.indexOf(mobileStage);
    if (dx < 0 && idx < stages.length - 1) setMobileStage(stages[idx + 1]);
    else if (dx > 0 && idx > 0) setMobileStage(stages[idx - 1]);
  };
  return <div className="space-y-5"><div className="flex flex-col justify-between gap-4 xl:flex-row xl:items-end"><div><p className="text-sm font-medium text-crm-accent">Visão comercial</p><h1 className="font-display text-3xl font-semibold">Pipeline</h1><p className="mt-1 text-sm text-muted-foreground">O que está avançando — e o que pede atenção.</p></div><div className="grid grid-cols-2 gap-2 sm:flex"><Filter value={filters.seller} label="Vendedor" options={["Todos", ...sellers]} onChange={(seller) => setFilters({ seller })} /><Filter value={filters.service} label="Serviço" options={["Todos", ...serviceOptions]} onChange={(service) => setFilters({ service })} /><Filter value={filters.pain} label="Dor" options={["Todas", ...painOptions]} onChange={(pain) => setFilters({ pain })} /><Filter value={sort} label="Ordenar" options={["stagnant", "value", "created", "alphabetical"]} optionLabels={{ stagnant: "Mais parado", value: "Maior MRR", created: "Mais recente", alphabetical: "A–Z" }} onChange={(value) => setSort(value as Sort)} /></div></div>
    {!leads.length ? <EmptyState icon={Inbox} title="Nenhum lead no pipeline" description="Comece cadastrando um prospect para vê-lo aqui." /> : <>
    <div className="flex gap-2 overflow-x-auto pb-1 md:hidden">{stages.map((stage) => <Button key={stage} size="sm" variant={mobileStage === stage ? "default" : "outline"} className={cn(mobileStage === stage && "bg-crm-accent text-crm-accent-foreground")} onClick={() => setMobileStage(stage)}>{stageLabels[stage]}</Button>)}</div>
    <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={({ active }) => setActiveId(String(active.id))} onDragCancel={() => setActiveId(null)} onDragEnd={onEnd}>
      <div className="hidden gap-3 overflow-x-auto pb-6 md:flex">{stages.map((stage, index) => <PipelineColumn key={stage} stage={stage} leads={sorted.filter((lead) => lead.stage === stage)} separated={index === 5} />)}</div>
      <div className="md:hidden" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}><PipelineColumn stage={mobileStage} leads={sorted.filter((lead) => lead.stage === mobileStage)} mobile /></div>
      <DragOverlay>{active ? <LeadCard lead={active} overlay /> : null}</DragOverlay>
    </DndContext>
    </>}
  </div>;
}

function Filter({ value, label, options, optionLabels, onChange }: { value: string; label: string; options: string[]; optionLabels?: Record<string, string>; onChange: (value: string) => void }) { return <Select value={value} onValueChange={onChange}><SelectTrigger className="min-w-36 rounded-lg bg-crm-surface"><SelectValue placeholder={label} /></SelectTrigger><SelectContent>{options.map((option) => <SelectItem key={option} value={option}>{optionLabels?.[option] ?? option}</SelectItem>)}</SelectContent></Select>; }

function PipelineColumn({ stage, leads, separated, mobile }: { stage: PipelineStage; leads: Lead[]; separated?: boolean; mobile?: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: `stage-${stage}` });
  return <section ref={setNodeRef} className={cn("w-full shrink-0 rounded-2xl border border-border/70 bg-muted/30 p-3 transition-colors duration-200 md:w-[292px]", separated && "ml-5 border-l-2", isOver && "border-crm-accent bg-crm-accent/5")}><header className="mb-3 flex items-start justify-between px-1"><div><h2 className="font-display text-sm font-semibold">{stageLabels[stage]}</h2><p className="mt-1 text-xs text-muted-foreground">{formatCurrency(leads.reduce((sum, lead) => sum + lead.mrr, 0))} MRR</p></div><span className="rounded-lg bg-crm-surface px-2 py-1 text-xs font-semibold">{leads.length}</span></header><SortableContext items={leads.map((lead) => lead.id)} strategy={verticalListSortingStrategy}><div className={cn("space-y-3", mobile && "mx-auto max-w-xl")}>{leads.map((lead) => <LeadCard key={lead.id} lead={lead} mobile={mobile === true} />)}{!leads.length && <div className="grid min-h-28 place-items-center rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">Nenhum lead em {stageLabels[stage]} agora</div>}</div></SortableContext></section>;
}

function LeadCard({ lead, overlay, mobile }: { lead: Lead; overlay?: boolean; mobile?: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: lead.id });
  const openLead = useCrmStore((state) => state.openLead);
  const archive = useCrmStore((state) => state.archiveLeads);
  const requestMove = useCrmStore((state) => state.requestMove);
  const stagnant = lead.daysInStage > stageLimits[lead.stage];
  return <article ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn("group crm-card crm-card-interactive relative cursor-pointer p-4 transition-[transform,box-shadow,opacity] duration-200 ease-out", (isDragging || overlay) && "rotate-1 scale-[1.03] opacity-80")} onClick={() => openLead(lead.id)}>
    <div className="flex items-start justify-between gap-3"><div className="flex min-w-0 items-start gap-2">      <button aria-label={`Mover ${lead.company}`} className="crm-touch mt-0.5 flex items-center justify-center cursor-grab text-muted-foreground crm-focus" {...attributes} {...listeners} onClick={(e) => e.stopPropagation()}><GripVertical className="size-4" /></button><div className="min-w-0"><h3 className="truncate font-display text-sm font-bold">{lead.company}</h3><p className="mt-1 truncate text-xs text-muted-foreground">{lead.contact} · {lead.role}</p></div></div><span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-[10px] font-bold">{lead.ownerInitials}</span></div>
    <div className="mt-4 flex flex-wrap gap-1.5"><span className="rounded-lg bg-secondary px-2 py-1 text-[10px] font-medium">{lead.service}</span><span className="rounded-lg border border-border px-2 py-1 text-[10px] font-medium">{lead.mainPain}</span><span className={cn("rounded-lg px-2 py-1 text-[10px] font-medium", lead.temperature === "Quente" ? "bg-crm-accent/20" : lead.temperature === "Morno" ? "bg-secondary" : "bg-muted text-muted-foreground")}>{lead.temperature}</span></div><p className="mt-4 text-sm font-bold">{formatCurrency(lead.mrr)}<span className="font-normal text-muted-foreground">/mês</span></p>
    <footer className="mt-4 flex items-end justify-between gap-2 border-t border-border/60 pt-3"><span className={cn("rounded-lg bg-muted px-2 py-1 text-[10px] font-semibold", stagnant && "bg-crm-accent/20 text-foreground")}>{lead.daysInStage} dias</span><span className={cn("flex items-center gap-1 text-right text-[10px] text-muted-foreground", isOverdue(lead.nextStepDate) && "text-destructive")}><CalendarDays className="size-3" />{formatDate(lead.nextStepDate)}</span></footer>
    {!mobile && <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="absolute right-2 top-11 size-7 opacity-0 group-hover:opacity-100" onClick={(e) => e.stopPropagation()}><MoreHorizontal /></Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem onClick={() => window.open(whatsappUrl(lead.phone), "_blank", "noopener")}><MessageCircle />WhatsApp</DropdownMenuItem><DropdownMenuItem onSelect={() => openLead(lead.id)}>Ver ficha</DropdownMenuItem><DropdownMenuItem onSelect={() => archive([lead.id])}><Archive />Arquivar</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}
    {mobile && <div className="mt-3" onClick={(e) => e.stopPropagation()}><Select onValueChange={(stage) => requestMove(lead.id, stage as PipelineStage)}><SelectTrigger><SelectValue placeholder="Mover para..." /></SelectTrigger><SelectContent>{stages.filter((stage) => stage !== lead.stage).map((stage) => <SelectItem key={stage} value={stage}>{stageLabels[stage]}</SelectItem>)}</SelectContent></Select></div>}
  </article>;
}
