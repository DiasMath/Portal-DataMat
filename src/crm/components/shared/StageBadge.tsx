import { Badge } from "@/components/ui/badge";
import { stageLabels, type PipelineStage } from "../../data/types";
import { cn } from "@/lib/utils";

export function StageBadge({ stage }: { stage: PipelineStage }) {
  return <Badge variant="secondary" className={cn("rounded-lg border-0 font-medium", stage === "won" && "bg-crm-positive/15 text-crm-positive", stage === "lost" && "bg-destructive/10 text-destructive")}>{stageLabels[stage]}</Badge>;
}
