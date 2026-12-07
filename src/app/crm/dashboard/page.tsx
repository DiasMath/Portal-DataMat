import type { Metadata } from "next";
import { DashboardOverview } from "@/crm/components/dashboard/DashboardOverview";

export const metadata: Metadata = {
  title: "Dashboard — CRM DataMat",
  description: "Visão geral do desempenho comercial DataMat.",
};

export default function CrmDashboardPage() {
  return <DashboardOverview />;
}
