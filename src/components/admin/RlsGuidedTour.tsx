"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type TourPage = "dashboards" | "users";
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
    page: "dashboards",
    title: "O que a RLS protege?",
    description: "A RLS limita as linhas de dados que cada pessoa pode consultar no Power BI. O Portal também controla quem pode abrir cada dashboard.",
    detail: "Primeiro, prepare e publique as funções de segurança no modelo semântico do Power BI. O guia mostra onde vincular esse relatório e distribuir o acesso no Portal.",
    target: '[data-rls-tour="dashboard-header"]',
  },
  {
    page: "dashboards",
    title: "Vincule o relatório",
    description: "No cadastro do dashboard, escolha a empresa e informe o ReportId do relatório publicado no workspace dela.",
    detail: "Esta é uma demonstração. O guia não cria nem modifica dashboards; salve o cadastro somente depois de confirmar que o modelo Power BI está preparado.",
    target: '[data-rls-tour="dashboard-report"]',
  },
  {
    page: "dashboards",
    title: "Escolha o tipo de RLS",
    description: "Sem RLS: o Portal não envia uma função. Funções fixas: você cadastra os nomes das funções criadas no Power BI e escolhe uma para cada usuário.",
    detail: "O nome da função precisa corresponder exatamente ao do modelo semântico. Se um usuário não receber a função exigida, o dashboard não será aberto.",
    target: '[data-rls-tour="dashboard-mode"]',
  },
  {
    page: "dashboards",
    title: "Como funciona o modo dinâmico?",
    description: "O modelo Power BI contém uma única função chamada PortalAcesso. Ao abrir o relatório, o Portal envia nessa função os Turnos e CDs permitidos para o usuário.",
    detail: "Exemplo: Manhã + CD Sudeste mostra só os dados da manhã nesse CD. Crie no Power BI a função PortalAcesso com filtros nas tabelas Turnos e Unidades; o Portal não cria essa função automaticamente. Sem os dois valores, o acesso é negado.",
    target: '[data-rls-tour="dashboard-mode"]',
  },
  {
    page: "users",
    title: "Dê acesso ao dashboard",
    description: "No cadastro do usuário, defina a empresa e quais dashboards ele pode abrir. Esse acesso é separado da RLS de dados.",
    detail: "Mesmo com uma função RLS, a pessoa precisa ter permissão para abrir o dashboard. O guia abriu esta tela automaticamente para mostrar a próxima configuração.",
    target: '[data-rls-tour="user-permissions"]',
  },
  {
    page: "users",
    title: "Atribua os dados permitidos",
    description: "Para funções fixas, selecione a função do modelo. No modo dinâmico, preencha Turnos e CDs por dashboard; separe vários valores com vírgula.",
    detail: "Use * sozinho para liberar todos os valores de um campo. O bloco aparece quando há um dashboard com RLS cadastrado. Valores dinâmicos devem ser iguais aos do modelo Power BI.",
    target: '[data-rls-tour="user-rls"]',
    fallback: '[data-rls-tour="user-permissions"]',
  },
  {
    page: "users",
    title: "Salve e confira o resultado",
    description: "Depois de salvar o dashboard e o usuário, entre com uma conta de acesso total e outra limitada. Compare os números em todas as páginas relevantes.",
    detail: "Teste também uma conta sem atribuição: ela não deve receber o token do relatório. O guia não salvou nenhuma das alterações mostradas.",
    target: '[data-rls-tour="user-save"]',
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
  const router = useRouter();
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
    else router.push(`/admin/${destination.page}?rlsTour=${next}`);
  };

  return createPortal(
    <>
      {step === 0 && <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[70] bg-black/55" />}
      <section
        role="dialog"
        aria-modal="false"
        aria-labelledby="rls-tour-title"
        aria-describedby="rls-tour-description"
        className={`fixed bottom-4 left-4 right-4 z-[100] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-primary/40 bg-[#191a1e] p-5 text-[#f4ead8] shadow-[0_18px_70px_rgba(0,0,0,.5)] sm:left-auto sm:right-6 sm:w-[320px] xl:w-[410px] ${step >= 5 ? "sm:bottom-auto sm:top-20" : ""}`}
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
        {step === 3 && <div className="mt-4 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-xs">
          <span className="block text-[#bcb6ad]">Exemplo enviado à função PortalAcesso</span>
          <code className="mt-1 block break-all text-primary">|T:Manhã|U:CD Sudeste|</code>
        </div>}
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
