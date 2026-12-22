import { RunDetail } from "@/components/pipelines/RunDetail";

export default async function PipelinesRunPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  const { runId } = await params;
  return <RunDetail runId={runId} />;
}
