import type { Metadata } from "next";
import { AnalyticsPanel } from "@/crm/components/analytics/AnalyticsPanel";

export const metadata: Metadata = {
  title: "Analytics — CRM DataMat",
  description: "Análises históricas do funil comercial.",
};

export default function CrmAnalyticsPage() {
  return <AnalyticsPanel />;
}
