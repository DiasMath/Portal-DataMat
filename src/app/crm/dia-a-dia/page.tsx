import type { Metadata } from "next";
import { DayView } from "@/crm/components/dia-a-dia/DayView";

export const metadata: Metadata = {
  title: "Dia a Dia — CRM DataMat",
  description: "Agenda de follow-ups da equipe comercial.",
};

export default function CrmDiaADiaPage() {
  return <DayView />;
}
