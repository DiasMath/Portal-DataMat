export type AdminRecordCollection = "users" | "companies" | "dashboards" | "resources";

export async function fetchAdminRecords<T extends { id: string }>(collection: AdminRecordCollection, kind?: "dashboard" | "resource"): Promise<T[]> {
  const response = await fetch(`/api/admin/list?collection=${collection}${kind ? `&kind=${kind}` : ""}`, { cache: "no-store" });
  const result = await response.json().catch(() => ({})) as { records?: T[]; error?: string };
  if (!response.ok) throw new Error(result.error || "Não foi possível carregar os registros.");
  return result.records ?? [];
}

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
