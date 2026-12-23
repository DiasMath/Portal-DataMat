"use client";

import { useState } from "react";
import {
  ArrowLeftRight,
  Bell,
  CalendarClock,
  Cable,
  Database,
  Play,
  RefreshCcw,
  Search,
  Table2,
  type LucideIcon,
} from "lucide-react";
import type { DraftKind } from "./PipelineNodeInspector";

type CatalogItem = {
  kind: DraftKind;
  label: string;
  description: string;
  category: "Gatilho" | "Entrada" | "Processamento" | "Destino" | "Automação";
  icon: LucideIcon;
};

export const nodeCatalog: CatalogItem[] = [
  { kind: "schedule", label: "Agendamento", description: "Manual ou horário diário", category: "Gatilho", icon: CalendarClock },
  { kind: "source", label: "Fonte de dados", description: "API, arquivo ou banco", category: "Entrada", icon: Cable },
  { kind: "job", label: "Job", description: "Extrair ou transformar dados", category: "Processamento", icon: Play },
  { kind: "mapping", label: "Mapping", description: "Relacionar campos", category: "Processamento", icon: ArrowLeftRight },
  { kind: "stg", label: "STG", description: "Carregar tabela de estágio", category: "Destino", icon: Table2 },
  { kind: "dw", label: "DW", description: "Atualizar tabela ou procedure", category: "Destino", icon: Database },
  { kind: "gateway", label: "Gateway Power BI", description: "Atualizar o relatório", category: "Automação", icon: RefreshCcw },
  { kind: "alert", label: "Aviso", description: "Notificar o resultado", category: "Automação", icon: Bell },
];

const categories: CatalogItem["category"][] = ["Gatilho", "Entrada", "Processamento", "Destino", "Automação"];

export function PipelineNodeCatalog({ onAdd }: { onAdd: (kind: DraftKind) => void }) {
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLocaleLowerCase("pt-BR");
  const matches = nodeCatalog.filter(({ label, description }) =>
    !normalizedQuery || `${label} ${description}`.toLocaleLowerCase("pt-BR").includes(normalizedQuery),
  );

  return (
    <section aria-label="Adicionar elementos ao flow" className="flex h-full min-h-0 flex-col bg-[#1f2025] text-[#f5f0e7]">
      <div className="border-b border-white/10 px-4 py-3">
        <p className="text-[.6875rem] font-semibold uppercase tracking-[.14em] text-[#ffb03f]">CRIAR ETAPA</p>
        <h2 className="mt-1 text-sm font-semibold">Elementos do flow</h2>
        <p className="mt-1 text-xs leading-relaxed text-[#9f9d99]">Escolha uma etapa para configurar antes de inserir.</p>
        <label className="relative mt-3 block">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#92918f]" aria-hidden="true" />
          <span className="sr-only">Buscar elemento</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar elemento"
            className="h-9 w-full rounded-lg border border-white/15 bg-[#17181c] pl-9 pr-3 text-xs text-[#f5f0e7] placeholder:text-[#858481] focus:border-[#ffb03f] focus:outline-none"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        {categories.map((category) => {
          const items = matches.filter((item) => item.category === category);
          if (!items.length) return null;
          return (
            <div key={category}>
              <p className="px-1 text-[.625rem] font-semibold uppercase tracking-[.13em] text-[#898884]">{category}</p>
              <div className="mt-1.5 space-y-1.5">
                {items.map(({ kind, label, description, icon: Icon }) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => onAdd(kind)}
                    aria-label={`Adicionar ${label} ao flow`}
                    title={`Adicionar ${label} ao flow`}
                    className="flex w-full items-start gap-2.5 rounded-lg border border-white/[.08] bg-[#27282d] px-2.5 py-2.5 text-left transition hover:border-[#ffb03f]/55 hover:bg-[#ffb03f]/[.07] focus-visible:border-[#ffb03f]"
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-[#ffb03f]/10 text-[#ffb03f]"><Icon className="size-4" aria-hidden="true" /></span>
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-[#f5f0e7]">{label}</span>
                      <span className="mt-0.5 block text-[.6875rem] leading-snug text-[#aaa8a3]">{description}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        {matches.length === 0 && <p className="rounded-lg border border-dashed border-white/10 px-3 py-5 text-center text-xs text-[#aaa8a3]">Nenhum elemento encontrado.</p>}
      </div>
    </section>
  );
}
