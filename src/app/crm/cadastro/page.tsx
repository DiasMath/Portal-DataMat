import type { Metadata } from "next";
import { LeadForm } from "@/crm/components/cadastro/LeadForm";

export const metadata: Metadata = {
  title: "Novo cadastro — CRM DataMat",
  description: "Cadastro operacional de prospects.",
};

export default function CrmCadastroPage() {
  return <LeadForm />;
}
