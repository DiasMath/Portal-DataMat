import type { Activity, ContractStatus, Lead, PipelineStage, Temperature } from "./types";
import { companySizeOptions, competitorOptions, leadSourceOptions, opportunityTypeOptions, segmentOptions } from "./types";

const companies = [
  "Verde Norte", "Atlas Logística", "Lumina Saúde", "Vértice Foods", "Nexo Energia", "Cora Educação",
  "Orbe Finance", "Trama Varejo", "Movi Transportes", "Aster Labs", "Plena Agro", "Mosaico Tech",
  "Aquarela Seguros", "Senda Engenharia", "Faro Digital", "Prisma Legal", "Vale Urbano", "Brava Indústria",
  "Ponte Sistemas", "Clara Solar", "Tato RH", "Ritmo Mídia", "Nativa Bio", "Aurora Cloud",
];
const owners = [["Marina Costa", "MC"], ["Rafael Lima", "RL"], ["Joana Alves", "JA"]] as const;
const sdrs = ["Bruno Teixeira", "Camila Freitas", "Igor Salles"];
const services = ["Consultoria de BI", "Inteligência Artificial", "IT Consulting", "Systems Integration"];
const pains = ["Decisões no escuro", "Trabalho manual", "Dados fragmentados"];
const temperatures: Temperature[] = ["Quente", "Morno", "Frio"];
const distribution: PipelineStage[] = ["prospecting","prospecting","prospecting","prospecting","connection","connection","connection","connection","diagnosis","diagnosis","diagnosis","diagnosis","proposal","proposal","proposal","proposal","negotiation","negotiation","negotiation","negotiation","won","won","lost","lost"];
const now = new Date();
const isoOffset = (days: number, hour = 10) => {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
};
const pick = <T,>(list: readonly T[], index: number, fallback: T): T => list[index % list.length] ?? fallback;

export const mockLeads: Lead[] = companies.map((company, index) => {
  const ownerEntry = owners[index % owners.length] ?? owners[0];
  const [owner, ownerInitials] = ownerEntry;
  const stage = distribution[index] ?? "prospecting";
  const days = ((index * 3) % 14) + 1;
  const mainPain = pick(pains, index, "Trabalho manual");
  const contractStatus: ContractStatus = stage === "won" ? "Ativo" : stage === "lost" ? "Não aplicável" : stage === "negotiation" || stage === "proposal" ? "Em negociação" : "Não aplicável";
  return {
    id: `lead-${index + 1}`,
    opportunityId: `OPP-${now.getFullYear()}-${String(index + 1).padStart(3, "0")}`,
    company,
    legalName: `${company} Soluções Ltda.`,
    cnpj: `${String(12 + index).padStart(2, "0")}.345.678/0001-${String(10 + index).slice(-2)}`,
    segment: pick(segmentOptions, index, "Serviços financeiros"),
    companySize: pick(companySizeOptions, index * 2, "Média (50–249)"),
    contact: pick(["Ana Martins", "Carlos Souza", "Beatriz Nunes", "Diego Rocha"], index, "Ana Martins"),
    role: pick(["Diretora de Operações", "Head de Dados", "CEO", "Gerente Financeiro"], index, "Head de Dados"),
    phone: `(11) 9${String(81234567 + index * 173).slice(-8)}`,
    email: `contato@${company.toLowerCase().replace(/\s/g, "")}.com.br`,
    leadSource: pick(leadSourceOptions, index, "Indicação"),
    opportunityType: pick(opportunityTypeOptions, index, "Novo negócio"),
    sdr: pick(sdrs, index + 1, "Bruno Teixeira"),
    owner, ownerInitials,
    temperature: pick(temperatures, index + (days > 7 ? 2 : 0), "Morno"),
    stage,
    stageEnteredAt: isoOffset(-days),
    service: pick(services, index, "Consultoria de BI"),
    mainPain,
    pains: [mainPain, ...(index % 5 === 0 ? [pick(pains, index + 1, "Dados fragmentados")] : [])],
    notes: "Equipe busca mais previsibilidade e menos trabalho manual na operação comercial.",
    mrr: 1800 + index * 310,
    months: index % 3 === 0 ? 12 : 6,
    daysInStage: days,
    createdAt: isoOffset(-(index * 4 + 8)),
    lastInteraction: isoOffset(-(index % 8)),
    nextStep: pick(["Enviar diagnóstico", "Agendar demonstração", "Revisar proposta", "Ligar para decisor"], index, "Enviar diagnóstico"),
    nextStepDate: isoOffset((index % 5) - 2, 9 + (index % 7)),
    contractStatus,
    ...(stage === "won" || stage === "lost" ? { closeDate: isoOffset(-(index % 6)) } : {}),
    ...(index % 4 === 0 ? { competitor: pick(competitorOptions, index + 1, "Nenhum") } : {}),
    ...(stage === "lost" ? { lossReason: (index % 2 ? "Preço" : "Timing") as Lead["lossReason"] } : {}),
  };
});

export const mockActivities: Activity[] = mockLeads.flatMap((lead, index) => [
  { id: `activity-${index}-1`, leadId: lead.id, type: index % 3 === 0 ? "meeting" : "call", date: lead.lastInteraction, summary: index % 2 ? "Conversa de descoberta concluída" : "Contato inicial com boa receptividade", nextStep: lead.nextStep, nextStepDate: lead.nextStepDate },
  { id: `activity-${index}-2`, leadId: lead.id, type: "email", date: isoOffset(-((index % 12) + 4)), summary: "Material de apresentação enviado" },
]);

export const sellers = owners.map(([name]) => name);
export const sdrList = sdrs;
export const serviceOptions = services;
export const painOptions = pains;
export const lossReasons = ["Preço", "Concorrente", "Timing", "Sem fit"] as const;
