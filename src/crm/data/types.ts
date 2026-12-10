export const stages = ["prospecting", "connection", "diagnosis", "proposal", "negotiation", "won", "lost"] as const;
export type PipelineStage = (typeof stages)[number];
export type LossReason = "Preço" | "Concorrente" | "Timing" | "Sem fit";
export type ActivityType = "call" | "meeting" | "email" | "note" | "stage";
export type Temperature = "Quente" | "Morno" | "Frio";
export type ContractStatus = "Não aplicável" | "Em negociação" | "Ativo" | "Cancelado";

export const segmentOptions = ["Indústria", "Varejo", "Saúde", "Educação", "Serviços financeiros", "Logística", "Agronegócio", "Tecnologia", "Energia", "Setor público"];
export const companySizeOptions = ["Micro (até 9)", "Pequena (10–49)", "Média (50–249)", "Grande (250+)"];
export const leadSourceOptions = ["Indicação", "Inbound / site", "Prospecção ativa", "Evento", "LinkedIn", "Parceiro", "Base de clientes"];
export const opportunityTypeOptions = ["Novo negócio", "Upsell", "Cross-sell", "Renovação"];
export const temperatureOptions: Temperature[] = ["Quente", "Morno", "Frio"];
export const contractStatusOptions: ContractStatus[] = ["Não aplicável", "Em negociação", "Ativo", "Cancelado"];
export const competitorOptions = ["Nenhum", "Solução interna", "Concorrente local", "Big Four", "Fornecedor atual"];

export interface Activity {
  id: string;
  leadId: string;
  type: ActivityType;
  date: string;
  summary: string;
  nextStep?: string;
  nextStepDate?: string;
}

export interface Lead {
  id: string;
  opportunityId: string;
  company: string;
  legalName: string;
  cnpj: string;
  segment: string;
  companySize: string;
  contact: string;
  role: string;
  phone: string;
  email: string;
  leadSource: string;
  opportunityType: string;
  service: string;
  mainPain: string;
  pains: string[];
  sdr: string;
  owner: string;
  ownerInitials: string;
  temperature: Temperature;
  stage: PipelineStage;
  stageEnteredAt: string;
  notes: string;
  mrr: number;
  months: number;
  daysInStage: number;
  createdAt: string;
  lastInteraction: string;
  nextStep: string;
  nextStepDate: string;
  closeDate?: string;
  competitor?: string;
  contractStatus: ContractStatus;
  churnDate?: string;
  archived?: boolean;
  lossReason?: LossReason | undefined;
}

export const stageLabels: Record<PipelineStage, string> = {
  prospecting: "Prospecção", connection: "Conexão", diagnosis: "Diagnóstico",
  proposal: "Proposta", negotiation: "Negociação", won: "Fechado ganho", lost: "Fechado perdido",
};

export const stageLimits: Record<PipelineStage, number> = {
  prospecting: 3, connection: 5, diagnosis: 7, proposal: 8, negotiation: 10, won: 999, lost: 999,
};

export const stageProbability: Record<PipelineStage, number> = {
  prospecting: 0.1, connection: 0.2, diagnosis: 0.4, proposal: 0.55, negotiation: 0.7, won: 1, lost: 0,
};
