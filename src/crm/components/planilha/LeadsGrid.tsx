"use client";

import { useMemo, useState } from "react";
import { TableVirtuoso } from "react-virtuoso";
import { Archive, ArrowDownUp, Columns3, Download, FilterX, Search, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLeads } from "../../hooks/use-crm";
import { stageLabels, stageLimits, type Lead } from "../../data/types";
import { sellers } from "../../data/mock-leads";
import { useCrmStore } from "../../store/crm-store";
import { daysSince, formatCurrency, formatDate } from "../../lib/format";
import { exportTabularData, type ExportFormat } from "@/lib/export/tabular-export";
import { cn } from "@/lib/utils";

type ColumnKey =
  | "opportunityId" | "createdAt" | "company" | "cnpj" | "segment" | "companySize" | "contact" | "role"
  | "leadSource" | "opportunityType" | "service" | "mainPain" | "sdr" | "owner" | "temperature"
  | "daysNoContact" | "next" | "nextDate" | "stage" | "stageEnteredAt" | "days" | "mrr" | "months" | "tcv"
  | "closeDate" | "lossReason" | "competitor" | "contractStatus" | "churnDate" | "notes";

const columns: { key: ColumnKey; label: string; width: string }[] = [
  { key: "opportunityId", label: "ID Oportunidade", width: "min-w-36" },
  { key: "createdAt", label: "Data de criação", width: "min-w-32" },
  { key: "company", label: "Empresa", width: "min-w-48" },
  { key: "cnpj", label: "CNPJ", width: "min-w-40" },
  { key: "segment", label: "Segmento de mercado", width: "min-w-44" },
  { key: "companySize", label: "Porte da empresa", width: "min-w-40" },
  { key: "contact", label: "Nome do contato", width: "min-w-40" },
  { key: "role", label: "Cargo do contato", width: "min-w-44" },
  { key: "leadSource", label: "Origem do lead", width: "min-w-40" },
  { key: "opportunityType", label: "Tipo de oportunidade", width: "min-w-44" },
  { key: "service", label: "Serviço de interesse", width: "min-w-48" },
  { key: "mainPain", label: "Dor principal", width: "min-w-44" },
  { key: "sdr", label: "SDR responsável", width: "min-w-40" },
  { key: "owner", label: "Closer responsável", width: "min-w-40" },
  { key: "temperature", label: "Temperatura", width: "min-w-32" },
  { key: "daysNoContact", label: "Dias sem contato", width: "min-w-36" },
  { key: "next", label: "Próximo passo", width: "min-w-48" },
  { key: "nextDate", label: "Data do próximo passo", width: "min-w-44" },
  { key: "stage", label: "Fase do funil", width: "min-w-36" },
  { key: "stageEnteredAt", label: "Entrada na fase", width: "min-w-36" },
  { key: "days", label: "Dias na fase", width: "min-w-32" },
  { key: "mrr", label: "Valor mensal (MRR)", width: "min-w-40" },
  { key: "months", label: "Meses de contrato", width: "min-w-40" },
  { key: "tcv", label: "Valor total (TCV)", width: "min-w-36" },
  { key: "closeDate", label: "Data de fechamento", width: "min-w-40" },
  { key: "lossReason", label: "Motivo da perda", width: "min-w-36" },
  { key: "competitor", label: "Concorrente envolvido", width: "min-w-44" },
  { key: "contractStatus", label: "Status do contrato", width: "min-w-40" },
  { key: "churnDate", label: "Data de cancelamento", width: "min-w-44" },
  { key: "notes", label: "Observações livres", width: "min-w-72" },
];

const defaultVisible: ColumnKey[] = ["opportunityId", "company", "segment", "contact", "leadSource", "service", "mainPain", "owner", "temperature", "stage", "days", "daysNoContact", "mrr", "tcv", "next", "nextDate"];
const editableColumns: ColumnKey[] = ["company", "cnpj", "contact", "role", "owner", "sdr", "mrr", "months", "next", "nextDate", "notes", "segment", "companySize", "leadSource", "opportunityType", "service", "mainPain", "temperature", "competitor"];
const fieldMap: Partial<Record<ColumnKey, keyof Lead>> = { company: "company", cnpj: "cnpj", contact: "contact", role: "role", owner: "owner", sdr: "sdr", mrr: "mrr", months: "months", next: "nextStep", nextDate: "nextStepDate", notes: "notes", segment: "segment", companySize: "companySize", leadSource: "leadSource", opportunityType: "opportunityType", service: "service", mainPain: "mainPain", temperature: "temperature", competitor: "competitor" };

export function LeadsGrid() {
  const leads = useLeads();
  const filters = useCrmStore((state) => state.filters);
  const setFilters = useCrmStore((state) => state.setFilters);
  const clearFilters = useCrmStore((state) => state.clearFilters);
  const openLead = useCrmStore((state) => state.openLead);
  const updateLead = useCrmStore((state) => state.updateLead);
  const archive = useCrmStore((state) => state.archiveLeads);
  const assign = useCrmStore((state) => state.assignLeads);
  const [selected, setSelected] = useState<string[]>([]);
  const [sort, setSort] = useState<{ key: ColumnKey; asc: boolean }>({ key: "company", asc: true });
  const [visible, setVisible] = useState<ColumnKey[]>(defaultVisible);
  const visibleColumns = columns.filter((column) => visible.includes(column.key));
  const rows = useMemo(() => [...leads].sort((a, b) => String(cellValue(a, sort.key)).localeCompare(String(cellValue(b, sort.key)), "pt-BR", { numeric: true }) * (sort.asc ? 1 : -1)), [leads, sort]);
  const toggleAll = () => setSelected(selected.length === rows.length ? [] : rows.map((lead) => lead.id));
  const exportData = (format: ExportFormat) => {
    try {
      const data = {
        columns: visibleColumns.map((column) => column.label),
        rows: (selected.length ? rows.filter((lead) => selected.includes(lead.id)) : rows).map((lead) =>
          Object.fromEntries(visibleColumns.map((column) => [column.label, cellValue(lead, column.key)]))
        ),
      };
      exportTabularData(data, format, { baseFilename: "leads-visiveis", sheetName: "Leads" });
      toast.success(`Exportação ${format.toUpperCase()} preparada`);
    } catch {
      toast.error("Falha ao exportar. Tente novamente.");
    }
  };
  return <div className="space-y-5"><div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end"><div><p className="text-sm font-medium text-crm-accent">Visão em massa</p><h1 className="font-display text-3xl font-semibold">Planilha</h1><p className="mt-1 text-sm text-muted-foreground">{rows.length} leads · {visibleColumns.length} de {columns.length} colunas</p></div><div className="flex flex-wrap gap-2"><div className="relative min-w-56 flex-1"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input className="pl-9" placeholder="Buscar empresa, CNPJ ou contato" value={filters.search} onChange={(e) => setFilters({ search: e.target.value })} /></div><DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline"><Columns3 />Colunas</Button></DropdownMenuTrigger><DropdownMenuContent className="max-h-96 overflow-y-auto">{columns.map((column) => <DropdownMenuCheckboxItem key={column.key} checked={visible.includes(column.key)} onCheckedChange={(checked) => setVisible((current) => checked ? [...current, column.key] : current.filter((item) => item !== column.key))}>{column.label}</DropdownMenuCheckboxItem>)}</DropdownMenuContent></DropdownMenu><DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline"><Download />Exportar</Button></DropdownMenuTrigger><DropdownMenuContent>{["CSV", "XLSX", "JSON"].map((format) => <DropdownMenuItem key={format} onSelect={() => exportData(format.toLowerCase() as ExportFormat)}>{format}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu></div></div>
    <div className="flex flex-wrap gap-2"><Button size="sm" variant={!filters.stagnantOnly ? "secondary" : "outline"} onClick={() => setFilters({ stagnantOnly: false, archivedOnly: false })}>Todos os leads</Button><Button size="sm" variant={filters.stagnantOnly ? "default" : "outline"} className={filters.stagnantOnly ? "bg-crm-accent text-crm-accent-foreground" : ""} onClick={() => setFilters({ stagnantOnly: true, archivedOnly: false })}>Estagnados</Button><Button size="sm" variant={filters.archivedOnly ? "default" : "outline"} className={filters.archivedOnly ? "bg-crm-accent text-crm-accent-foreground" : ""} onClick={() => setFilters({ archivedOnly: !filters.archivedOnly, stagnantOnly: false })}>Arquivados</Button><Button size="sm" variant="outline" onClick={() => { setFilters({ stagnantOnly: false, archivedOnly: false }); toast.info("Visualização “Fechando este mês” aplicada"); }}>Fechando este mês</Button><Button size="sm" variant="outline" onClick={() => setVisible(columns.map((column) => column.key))}>Todas as colunas</Button><Button size="sm" variant="ghost" onClick={() => setVisible(defaultVisible)}>Colunas essenciais</Button></div>
    {rows.length ? <>
    <div className="space-y-2 md:hidden">{rows.map((lead) => <button key={lead.id} onClick={() => openLead(lead.id)} className="crm-card crm-card-interactive w-full p-4 text-left"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="truncate font-display text-sm font-bold">{lead.company}</h3><p className="mt-1 truncate text-xs text-muted-foreground">{lead.contact} · {lead.role}</p></div><span className={cn("shrink-0 rounded-lg px-2 py-0.5 text-[10px] font-semibold", lead.temperature === "Quente" ? "bg-crm-accent/20" : lead.temperature === "Morno" ? "bg-secondary" : "bg-muted text-muted-foreground")}>{lead.temperature}</span></div><div className="mt-3 flex items-center gap-3 text-xs"><span className="rounded-lg bg-secondary px-2 py-0.5 font-medium">{stageLabels[lead.stage]}</span><span className="font-bold">{formatCurrency(lead.mrr)}<span className="font-normal text-muted-foreground">/mês</span></span><span className="ml-auto text-muted-foreground">{daysSince(lead.lastInteraction)}d sem contato</span></div></button>)}</div>
    <div className="crm-card overflow-hidden hidden md:block"><div className="overflow-x-auto"><TableVirtuoso style={{ height: 560, minWidth: 1450 }} data={rows} fixedHeaderContent={() => <tr className="bg-crm-surface"><th className="w-12 p-3"><Checkbox checked={selected.length === rows.length} onCheckedChange={toggleAll} /></th>{visibleColumns.map((column) => <th key={column.key} className={`${column.width} border-b border-border p-3 text-left text-xs font-semibold`}><button className="flex items-center gap-1" onClick={() => setSort({ key: column.key, asc: sort.key === column.key ? !sort.asc : true })}>{column.label}<ArrowDownUp className="size-3" /></button></th>)}</tr>} itemContent={(_, lead) => <><td className="border-b border-border/60 p-3" onClick={(e) => e.stopPropagation()}><Checkbox checked={selected.includes(lead.id)} onCheckedChange={() => setSelected((current) => current.includes(lead.id) ? current.filter((id) => id !== lead.id) : [...current, lead.id])} /></td>{visibleColumns.map((column) => <EditableCell key={column.key} lead={lead} column={column.key} update={updateLead} onOpen={() => openLead(lead.id)} />)}</>} components={{ TableRow: ({ children, ...props }) => <tr {...props} className="cursor-pointer bg-crm-surface text-sm transition-colors hover:bg-muted/50">{children}</tr>, Table: ({ children, ...props }) => <table {...props} className="w-full border-collapse">{children}</table> }} /></div></div></>
    : <div className="crm-card grid min-h-80 place-items-center p-8 text-center"><div><FilterX className="mx-auto size-8 text-muted-foreground" /><h2 className="mt-4 font-display text-lg font-semibold">Nenhum lead encontrado com esses filtros</h2><Button className="mt-4" variant="outline" onClick={clearFilters}>Limpar filtros</Button></div></div>}
    {selected.length > 0 && <div className="crm-glass fixed bottom-5 left-1/2 z-crm-floating flex -translate-x-1/2 items-center gap-2 rounded-2xl p-2 pl-4"><span className="mr-2 whitespace-nowrap text-sm font-semibold">{selected.length} selecionados</span><Select onValueChange={(owner) => { try { assign(selected, owner); toast.success("Closer atualizado"); } catch { toast.error("Falha ao atribuir closer."); } }}><SelectTrigger className="w-44"><UserRound /><SelectValue placeholder="Atribuir" /></SelectTrigger><SelectContent>{sellers.map((seller) => <SelectItem key={seller} value={seller}>{seller}</SelectItem>)}</SelectContent></Select><Button variant="outline" onClick={() => exportData("csv")}><Download />Exportar</Button><Button variant="destructive" onClick={() => { try { const archivedLeads = rows.filter((l) => selected.includes(l.id)); archive(selected); setSelected([]); toast("Leads arquivados", { action: { label: "Desfazer", onClick: () => { archivedLeads.forEach((l) => useCrmStore.getState().updateLead(l.id, { archived: false })); toast.success("Arquivamento desfeito"); } } }); } catch { toast.error("Falha ao arquivar leads."); } }}><Archive />Arquivar</Button></div>}
  </div>;
}

function EditableCell({ lead, column, update, onOpen }: { lead: Lead; column: ColumnKey; update: (id: string, patch: Partial<Lead>) => void; onOpen: () => void }) {
  const editable = editableColumns.includes(column);
  const [editing, setEditing] = useState(false); const [value, setValue] = useState(String(cellValue(lead, column)));
  const commit = () => { const key = fieldMap[column]; if (key) update(lead.id, { [key]: column === "mrr" || column === "months" ? Number(value.replace(/\D/g, "")) : value } as Partial<Lead>); setEditing(false); };
  if (editing) return <td className="border-b border-border/60 p-1"><Input autoFocus value={value} onChange={(e) => setValue(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setEditing(false); }} /></td>;
  return <td className="max-w-80 truncate border-b border-border/60 p-3 text-sm" onClick={onOpen} onDoubleClick={(e) => { e.stopPropagation(); if (editable) { setValue(String(cellValue(lead, column))); setEditing(true); } }}>{displayValue(lead, column)}</td>;
}

function cellValue(lead: Lead, key: ColumnKey): string | number {
  const map: Record<ColumnKey, string | number> = {
    opportunityId: lead.opportunityId, createdAt: lead.createdAt, company: lead.company, cnpj: lead.cnpj,
    segment: lead.segment, companySize: lead.companySize, contact: lead.contact, role: lead.role,
    leadSource: lead.leadSource, opportunityType: lead.opportunityType, service: lead.service, mainPain: lead.mainPain,
    sdr: lead.sdr, owner: lead.owner, temperature: lead.temperature, daysNoContact: daysSince(lead.lastInteraction),
    next: lead.nextStep, nextDate: lead.nextStepDate, stage: stageLabels[lead.stage], stageEnteredAt: lead.stageEnteredAt,
    days: lead.daysInStage, mrr: lead.mrr, months: lead.months, tcv: lead.mrr * lead.months,
    closeDate: lead.closeDate ?? "", lossReason: lead.lossReason ?? "—", competitor: lead.competitor ?? "—",
    contractStatus: lead.contractStatus, churnDate: lead.churnDate ?? "", notes: lead.notes,
  };
  return map[key];
}

function displayValue(lead: Lead, key: ColumnKey) {
  const value = cellValue(lead, key);
  if (key === "mrr" || key === "tcv") return formatCurrency(Number(value));
  if (["createdAt", "nextDate", "stageEnteredAt", "closeDate", "churnDate"].includes(key)) return value ? formatDate(String(value)) : "—";
  if (key === "daysNoContact") return `${value} dias`;
  if (key === "months") return `${value} meses`;
  if (key === "days") return <span className={lead.daysInStage > stageLimits[lead.stage] ? "font-semibold text-crm-accent" : ""}>{value} dias</span>;
  if (key === "temperature") return <span className={`rounded-lg px-2 py-0.5 text-xs font-semibold ${lead.temperature === "Quente" ? "bg-crm-accent/20" : lead.temperature === "Morno" ? "bg-secondary" : "bg-muted text-muted-foreground"}`}>{value}</span>;
  return value;
}
