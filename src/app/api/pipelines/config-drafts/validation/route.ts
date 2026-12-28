import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { CONFIG_DRAFT_MAX_ITEMS, ConfigDraftError, storedConfigDraft } from "@/lib/pipelines/config-draft";
import { validateConfigDrafts, type FlowCandidate } from "@/lib/pipelines/config-validation";
import { isFlowDraftTenantAllowed, parseFlowTenantId } from "@/lib/pipelines/flow-draft";
import type { PipelineInventory } from "@/lib/pipelines/inventory";
import { normalizeSchemaInventory, type PipelineSchemaInventory } from "@/lib/pipelines/schema-inventory";
import { localSheetsConfig } from "@/lib/pipelines/local-sheets-source";
import { localSqlMetadataConfig } from "@/lib/pipelines/local-sql-metadata";
import { localFileConfig } from "@/lib/pipelines/local-file-source";
import { localDriveConfig } from "@/lib/pipelines/local-drive-source";
import { allowedStgTables, localStgSchemaConfig, recentLocalStgSchema } from "@/lib/pipelines/local-stg-schema";
import { recentDriveObservations, recentFileObservations, recentSheetsObservations, recentSqlObservations } from "@/lib/pipelines/source-observation-memory";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    const tenantId = parseFlowTenantId(request.nextUrl.searchParams.get("tenantId"));
    if (!isFlowDraftTenantAllowed(tenantId)) throw new ConfigDraftError(403, "Tenant não habilitado para rascunhos.");
    if (!adminDb) throw new ConfigDraftError(503, "Armazenamento indisponível.");
    const [configDocs, flowDocs, inventoryDoc, schemaDoc] = await Promise.all([
      adminDb.collection("pipelineConfigDrafts").doc(tenantId).collection("items").limit(CONFIG_DRAFT_MAX_ITEMS + 1).get(),
      adminDb.collection("pipelineFlowDrafts").doc(tenantId).collection("flows").limit(51).get(),
      adminDb.collection("pipelineInventories").doc(tenantId).get(),
      adminDb.collection("pipelineSchemas").doc(tenantId).get(),
    ]);
    if (configDocs.size > CONFIG_DRAFT_MAX_ITEMS || flowDocs.size > 50) throw new ConfigDraftError(503, "Quantidade de rascunhos inconsistente.");
    const drafts = configDocs.docs.map((doc) => {
      const draft = storedConfigDraft(doc.id, doc.data());
      if (draft.tenantId !== tenantId) throw new ConfigDraftError(503, "Rascunho armazenado em tenant incorreto.");
      return draft;
    });
    const flows: FlowCandidate[] = flowDocs.docs.map((doc) => {
      const data = doc.data();
      if (data.tenantId !== tenantId || typeof data.name !== "string" || data.name.length > 100 || !data.name.trim() || /[\u0000-\u001f\u007f]/.test(data.name)) throw new ConfigDraftError(503, "Flow armazenado em tenant incorreto ou inválido.");
      return { id: doc.id, tenantId, name: data.name, nodes: data.nodes, edges: data.edges };
    });
    const candidate = inventoryDoc.exists ? inventoryDoc.data() as PipelineInventory : null;
    const inventory = candidate?.tenantId === tenantId ? candidate : null;
    let schema: PipelineSchemaInventory | null = null;
    const schemaCandidate = schemaDoc.data();
    if (schemaCandidate?.tenantId === tenantId) {
      try {
        schema = normalizeSchemaInventory({
          schemaVersion: schemaCandidate.schemaVersion, source: schemaCandidate.source, tenantId: schemaCandidate.tenantId,
          capturedAt: schemaCandidate.capturedAt, tables: schemaCandidate.tables,
        }, Date.now(), false);
      } catch { /* Metadados opcionais inválidos não impedem a validação dos rascunhos. */ }
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname);
    const localSchemaConfig = local ? localStgSchemaConfig(tenantId) : null;
    if (localSchemaConfig && candidate?.tenantId === tenantId) {
      try {
        const allowed = allowedStgTables(candidate, localSchemaConfig);
        schema = recentLocalStgSchema(tenantId, allowed.identity) ?? schema;
      } catch { /* Inventário trocado ou inválido nunca reutiliza a observação local. */ }
    }
    const sheetsConfig = local ? localSheetsConfig(tenantId) : null;
    const sqlConfig = local ? localSqlMetadataConfig() : null;
    const fileConfig = local ? localFileConfig(tenantId) : null;
    const driveConfig = local ? localDriveConfig(tenantId) : null;
    const sourceObservations = [...recentSheetsObservations(tenantId, sheetsConfig, drafts),
      ...recentSqlObservations(tenantId, sqlConfig, drafts),
      ...recentFileObservations(tenantId, fileConfig, drafts),
      ...recentDriveObservations(tenantId, driveConfig, drafts)];
    return NextResponse.json(validateConfigDrafts(tenantId, drafts, flows, inventory, schema, Date.now(), sourceObservations), { headers: noStore });
  } catch (error) {
    if (error instanceof ConfigDraftError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
    return NextResponse.json({ error: "Não foi possível validar os rascunhos." }, { status: 503, headers: noStore });
  }
}
