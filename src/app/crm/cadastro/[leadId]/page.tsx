"use client";

import { useParams } from "next/navigation";
import { LeadForm } from "@/crm/components/cadastro/LeadForm";

export default function CrmEditLeadPage() {
  const params = useParams<{ leadId: string }>();
  return <LeadForm leadId={params.leadId} />;
}
