import { adminDb } from "@/lib/firebase-admin";
import { CONFIG_DRAFT_MAX_ITEMS, storedConfigDraft, type ConfigDraft } from "./config-draft";

const nameKey = (value: string) => value.trim().normalize("NFKC").toLocaleLowerCase("pt-BR");

/** Returns a source only when its saved draft is unique for this tenant. */
export async function boundSheetsSourceDraft(tenantId: string, sourceName: string): Promise<ConfigDraft | null> {
  if (!adminDb) return null;
  const docs = await adminDb.collection("pipelineConfigDrafts").doc(tenantId).collection("items")
    .limit(CONFIG_DRAFT_MAX_ITEMS + 1).get();
  if (docs.size > CONFIG_DRAFT_MAX_ITEMS) return null;
  const matches = docs.docs.flatMap((doc) => {
    try {
      const draft = storedConfigDraft(doc.id, doc.data());
      return draft.tenantId === tenantId && draft.kind === "source" && draft.config.type === "google_sheets"
        && nameKey(draft.name) === nameKey(sourceName) ? [draft] : [];
    } catch { return []; }
  });
  return matches.length === 1 ? matches[0] : null;
}
