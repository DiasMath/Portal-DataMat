import { RunDetail } from "@/components/pipelines/RunDetail";

export default async function PipelinesRunPage({
  params,
  searchParams,
}: {
  params: Promise<{ runId: string }>;
  searchParams: Promise<{ tenantId?: string }>;
}) {
  const { runId } = await params;
  const { tenantId } = await searchParams;
  return <RunDetail runId={runId} initialTenantId={tenantId} />;
}
