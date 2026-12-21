"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type TourPage = "users";
type TourStep = {
  page: TourPage;
  title: string;
  description: string;
  detail: string;
  target: string;
  fallback?: string;
};

const steps: TourStep[] = [
  {
    page: "users",
    title: "Prepare uma cópia para testar",
    description: "Crie as funções RLS em uma cópia do modelo no Power BI, publique a cópia e cadastre seu relatório como dashboard inativo. Depois clique em Atualizar funções do Power BI.",
    detail: "Os dashboards atuais sem RLS continuam como estão. Se você adicionar RLS a um relatório ativo, usuários sem função atribuída podem deixar de abri-lo. Teste na cópia antes de mudar o relatório usado pelos clientes.",
    target: '[data-rls-tour="users-header"]',
  },
  {
    page: "users",
    title: "Escolha uma conta de teste",
    description: "No cadastro da conta de teste, selecione a empresa e o dashboard da cópia. Mantenha os usuários reais sem alterações nesta etapa.",
    detail: "A permissão de dashboard controla quais relatórios aparecem. A função RLS da próxima etapa limita os dados dentro do relatório.",
    target: '[data-rls-tour="user-permissions"]',
  },
  {
    page: "users",
    title: "Escolha os dados permitidos",
    description: "Selecione uma função publicada para o dashboard de teste. PortalAcesso mostra Turnos e CDs: valores do mesmo campo se somam; Turno e CD se cruzam.",
    detail: "Escolha Sem acesso aos dados para bloquear. Feche o guia, salve e reabra a conta de teste. Ative apenas a cópia para testar acesso total e limitado; depois desative-a até configurar os usuários reais.",
    target: '[data-rls-tour="user-rls"]',
    fallback: '[data-rls-tour="user-permissions"]',
  },
];

export const RLS_TOUR_STEP_COUNT = steps.length;

export function RlsGuidedTour({
  page,
  step,
  onStepChange,
  onClose,
}: {
  page: TourPage;
  step: number | null;
  onStepChange: (step: number) => void;
  onClose: () => void;
}) {
  const nextRef = useRef<HTMLButtonElement>(null);
  const current = step === null ? null : steps[step];

  useEffect(() => {
    if (step === null || !current || current.page !== page) return;
    let restoreHighlight = () => {};
    let highlighted = false;
    let repositionTimer: number | undefined;
    let revealCurrent = () => {};
    const highlight = (useFallback = false) => {
      if (highlighted) return;
      const element = document.querySelector<HTMLElement>(current.target)
        ?? (useFallback && current.fallback ? document.querySelector<HTMLElement>(current.fallback) : null);
      if (!element) return;
      highlighted = true;
      const scrollContainer = element.closest<HTMLElement>('[role="dialog"][data-state="open"]');
      observer.disconnect();
      if (scrollContainer) observer.observe(scrollContainer, { childList: true, subtree: true });
      const reveal = () => {
        if (!scrollContainer) {
          element.scrollIntoView({ behavior: "auto", block: "nearest", inline: "nearest" });
          return;
        }
        const targetBox = element.getBoundingClientRect();
        const containerBox = scrollContainer.getBoundingClientRect();
        const inset = 16;
        if (targetBox.bottom > containerBox.bottom - inset) {
          scrollContainer.scrollTop += targetBox.bottom - containerBox.bottom + inset;
        } else if (targetBox.top < containerBox.top + inset) {
          scrollContainer.scrollTop -= containerBox.top + inset - targetBox.top;
        }
      };
      revealCurrent = reveal;
      reveal();
      repositionTimer = window.setTimeout(reveal, 250);
      const oldOutline = element.style.outline;
      const oldOutlineOffset = element.style.outlineOffset;
      const oldBoxShadow = element.style.boxShadow;
      const oldPosition = element.style.position;
      const oldZIndex = element.style.zIndex;
      element.style.outline = "2px solid #eab54d";
      element.style.outlineOffset = "5px";
      element.style.boxShadow = "0 0 0 7px rgba(234, 181, 77, 0.12)";
      if (step === 0) {
        element.style.position = "relative";
        element.style.zIndex = "80";
      }
      restoreHighlight = () => {
        element.style.outline = oldOutline;
        element.style.outlineOffset = oldOutlineOffset;
        element.style.boxShadow = oldBoxShadow;
        element.style.position = oldPosition;
        element.style.zIndex = oldZIndex;
      };
    };
    const observer = new MutationObserver(() => {
      if (highlighted) revealCurrent();
      else highlight();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const timer = window.setTimeout(() => highlight(), 0);
    const fallbackTimer = window.setTimeout(() => highlight(true), 3000);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(fallbackTimer);
      window.clearTimeout(repositionTimer);
      observer.disconnect();
      restoreHighlight();
    };
  }, [current, page, step]);

  useEffect(() => {
    if (step === null) return;
    nextRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [step, onClose]);

  if (step === null || !current || current.page !== page || typeof document === "undefined") return null;

  const goTo = (next: number) => {
    const destination = steps[next];
    if (!destination) return onClose();
    if (destination.page === page) onStepChange(next);
  };

  return createPortal(
    <>
      {step === 0 && <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[70] bg-black/55" />}
      <section
        role="dialog"
        aria-modal="false"
        aria-labelledby="rls-tour-title"
        aria-describedby="rls-tour-description"
        className={`fixed bottom-4 left-4 right-4 z-[100] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-primary/40 bg-[#191a1e] p-5 text-[#f4ead8] shadow-[0_18px_70px_rgba(0,0,0,.5)] sm:left-auto sm:right-6 sm:w-[320px] xl:w-[410px] ${step >= 2 ? "sm:bottom-auto sm:top-20" : ""}`}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[.14em] text-primary">
            <ShieldCheck className="size-4" /> Guia de RLS · {step + 1}/{RLS_TOUR_STEP_COUNT}
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar guia de RLS" className="rounded-md p-1 text-[#bcb6ad] hover:bg-white/10 hover:text-white">
            <X className="size-4" />
          </button>
        </div>
        <div className="mb-4 flex gap-1" aria-hidden="true">
          {steps.map((_, index) => <span key={index} className={`h-1 flex-1 rounded-full ${index <= step ? "bg-primary" : "bg-white/15"}`} />)}
        </div>
        <h2 id="rls-tour-title" className="font-heading text-xl font-semibold">{current.title}</h2>
        <p id="rls-tour-description" className="mt-3 text-sm leading-relaxed text-[#f4ead8]">{current.description}</p>
        <p className="mt-3 text-sm leading-relaxed text-[#bcb6ad]">{current.detail}</p>
        <div className="mt-6 flex items-center justify-between gap-3">
          <Button type="button" variant="ghost" onClick={onClose} className="text-[#bcb6ad] hover:text-white">Pular</Button>
          <div className="flex gap-2">
            {step > 0 && <Button type="button" variant="outline" onClick={() => goTo(step - 1)} aria-label="Etapa anterior"><ArrowLeft className="size-4" /></Button>}
            <Button ref={nextRef} type="button" onClick={() => goTo(step + 1)}>
              {step === steps.length - 1 ? "Concluir" : "Próximo"}
              {step < steps.length - 1 && <ArrowRight className="ml-2 size-4" />}
            </Button>
          </div>
        </div>
      </section>
    </>,
    document.body,
  );
}
