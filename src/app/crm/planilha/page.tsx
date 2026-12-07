import type { Metadata } from "next";
import { LeadsGrid } from "@/crm/components/planilha/LeadsGrid";

export const metadata: Metadata = {
  title: "Planilha — CRM DataMat",
  description: "Visão em massa dos leads DataMat.",
};

export default function CrmPlanilhaPage() {
  return <LeadsGrid />;
}
