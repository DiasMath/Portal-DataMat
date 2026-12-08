export type AdminRecordCollection = "users" | "companies" | "dashboards" | "resources";

export async function mutateAdminRecord(
  collection: AdminRecordCollection,
  method: "POST" | "PATCH" | "DELETE",
  options: { id?: string; data?: Record<string, unknown> },
): Promise<{ id?: string }> {
  const response = await fetch("/api/admin/records", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ collection, ...options }),
  });
  const result = await response.json().catch(() => ({})) as { id?: string; error?: string };
  if (!response.ok) throw new Error(result.error || "Não foi possível salvar a alteração.");
  return result;
}
