import { RunsList } from "@/components/pipelines/RunsList";

export default async function PipelinesRunsPage({ searchParams }: { searchParams: Promise<{ tenantId?: string }> }) {
  const { tenantId } = await searchParams;
  return <RunsList initialTenantId={tenantId} />;
}
