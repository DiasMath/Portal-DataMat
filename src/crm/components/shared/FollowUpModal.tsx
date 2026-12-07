"use client";

import { useState } from "react";
import { Phone, Video, Mail, StickyNote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useCrmStore } from "../../store/crm-store";
import type { ActivityType } from "../../data/types";
import { cn } from "@/lib/utils";

const types: { id: ActivityType; label: string; icon: typeof Phone }[] = [
  { id: "call", label: "Ligação", icon: Phone }, { id: "meeting", label: "Reunião", icon: Video },
  { id: "email", label: "E-mail", icon: Mail }, { id: "note", label: "Nota", icon: StickyNote },
];

export function FollowUpModal() {
  const leadId = useCrmStore((state) => state.followUpLeadId);
  const close = useCrmStore((state) => state.openFollowUp);
  const add = useCrmStore((state) => state.addActivity);
  const [type, setType] = useState<ActivityType>("call");
  const [summary, setSummary] = useState("");
  const [nextStep, setNextStep] = useState("");
  const [date, setDate] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dirty = Boolean(summary || nextStep || date);
  const tryClose = () => dirty ? setConfirmDiscard(true) : close(null);
  const save = () => {
    if (!leadId || !nextStep || !date) return;
    add({ leadId, type, summary: summary || "Interação registrada", date: new Date().toISOString(), nextStep, nextStepDate: new Date(`${date}T12:00:00`).toISOString() });
    setSummary(""); setNextStep(""); setDate(""); setConfirmDiscard(false);
  };
  return <Dialog open={Boolean(leadId)} onOpenChange={(open) => { if (!open) tryClose(); }}>
    <DialogContent onEscapeKeyDown={(e) => { e.preventDefault(); tryClose(); }} onPointerDownOutside={(e) => { e.preventDefault(); tryClose(); }} className="crm-glass rounded-2xl sm:max-w-xl">
      <DialogHeader><DialogTitle>Registrar interação</DialogTitle><DialogDescription>Toda conversa termina com um próximo passo claro.</DialogDescription></DialogHeader>
      {confirmDiscard ? <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4"><p className="font-semibold">Descartar este registro?</p><p className="mt-1 text-sm text-muted-foreground">A interação ainda não foi salva.</p><div className="mt-4 flex gap-2"><Button variant="destructive" onClick={() => { close(null); setConfirmDiscard(false); setSummary(""); setNextStep(""); setDate(""); }}>Descartar</Button><Button variant="outline" onClick={() => setConfirmDiscard(false)}>Continuar editando</Button></div></div> : <>
        <div className="grid grid-cols-4 gap-2">{types.map(({ id, label, icon: Icon }) => <Button key={id} type="button" variant={type === id ? "default" : "outline"} className={cn("h-auto flex-col py-3", type === id && "bg-crm-accent text-crm-accent-foreground hover:bg-crm-accent/90")} onClick={() => setType(id)}><Icon />{label}</Button>)}</div>
        <div className="space-y-4"><Textarea placeholder="Resumo da interação" value={summary} onChange={(e) => setSummary(e.target.value)} /><div><label className="mb-1.5 block text-sm font-medium">Próximo passo *</label><Input value={nextStep} onChange={(e) => setNextStep(e.target.value)} placeholder="Ex.: enviar proposta revisada" /></div><div><label className="mb-1.5 block text-sm font-medium">Data do próximo passo *</label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div></div>
        <DialogFooter><Button variant="outline" onClick={tryClose}>Fechar</Button><Button className="bg-crm-accent text-crm-accent-foreground hover:bg-crm-accent/90" disabled={!nextStep || !date} onClick={save}>Salvar interação</Button></DialogFooter>
      </>}
    </DialogContent>
  </Dialog>;
}
