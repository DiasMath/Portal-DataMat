import type { Metadata } from "next";
import { PipelineBoard } from "@/crm/components/pipeline/PipelineBoard";

export const metadata: Metadata = {
  title: "Pipeline — CRM DataMat",
  description: "Pipeline comercial visual do CRM DataMat.",
};

export default function CrmPipelinePage() {
  return <PipelineBoard />;
}
