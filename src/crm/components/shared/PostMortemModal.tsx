"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { lossReasons } from "../../data/mock-leads";
import type { Lead, LossReason } from "../../data/types";
import { useCrmStore } from "../../store/crm-store";
import { cn } from "@/lib/utils";

export function PostMortemModal() {
  const pending = useCrmStore((state) => state.pendingClose);
  const lead = useCrmStore((state) => state.leads.find((item) => item.id === state.pendingClose?.leadId));
  const confirm = useCrmStore((state) => state.confirmClose);
  const cancel = useCrmStore((state) => state.cancelClose);
  const [reason, setReason] = useState<LossReason | undefined>();
  const [mrr, setMrr] = useState(0);
  const [months, setMonths] = useState(0);
  const [snapshot, setSnapshot] = useState<Lead | null>(null);
  useEffect(() => {
    if (!lead) return;
    const frame = requestAnimationFrame(() => {
      setMrr(lead.mrr);
      setMonths(lead.months);
      setReason(undefined);
      setSnapshot({ ...lead });
    });
    return () => cancelAnimationFrame(frame);
  }, [lead]);
  const lost = pending?.target === "lost";
  const handleConfirm = () => {
    if (snapshot) {
      const prev = { ...snapshot };
      confirm(reason, lost ? undefined : { mrr, months });
      toast(lost ? "Negócio fechado como perdido" : "Negócio fechado como ganho", {
        action: { label: "Desfazer", onClick: () => {
          useCrmStore.getState().updateLead(prev.id, { stage: prev.stage, daysInStage: prev.daysInStage, stageEnteredAt: prev.stageEnteredAt, closeDate: undefined, contractStatus: prev.contractStatus, lossReason: prev.lossReason });
          toast.success("Fechamento desfeito");
        }},
      });
    }
  };
  return <Dialog open={Boolean(pending)}>
    <DialogContent showCloseButton={false} onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()} className="border-crm-accent bg-crm-accent text-crm-accent-foreground sm:max-w-lg rounded-2xl">
      <DialogHeader><DialogTitle className="text-2xl">{lost ? "Antes de encerrar" : "Confirme o fechamento"}</DialogTitle><DialogDescription className="text-crm-accent-foreground/70">{lead?.company} ainda não mudou de fase. Confirme os dados para concluir.</DialogDescription></DialogHeader>
      {lost ? <div className="grid grid-cols-2 gap-2">{lossReasons.map((item) => <Button key={item} variant="outline" onClick={() => setReason(item)} className={cn("border-crm-accent-foreground/20 bg-transparent text-crm-accent-foreground hover:bg-crm-accent-foreground/10", reason === item && "bg-crm-accent-foreground text-crm-accent")}>{item}</Button>)}</div> : <div className="grid grid-cols-2 gap-3"><div><label className="mb-1 block text-sm">MRR final</label><Input type="number" value={mrr} onChange={(e) => setMrr(Number(e.target.value))} className="bg-crm-surface text-foreground" /></div><div><label className="mb-1 block text-sm">Meses</label><Input type="number" value={months} onChange={(e) => setMonths(Number(e.target.value))} className="bg-crm-surface text-foreground" /></div></div>}
      <DialogFooter><Button variant="ghost" onClick={cancel}>Cancelar</Button><Button className="bg-crm-accent-foreground text-crm-accent hover:bg-crm-accent-foreground/90" disabled={lost && !reason} onClick={handleConfirm}>Confirmar fechamento</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
