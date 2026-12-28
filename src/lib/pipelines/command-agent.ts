import { NextRequest } from "next/server";
import { allowedCommandTenant, authorizedCommandAgent, CommandProtocolError, parseCommandTenant } from "@/lib/pipelines/command-protocol";
import { requireSynthetic } from "@/lib/pipelines/command-store";

export function commandAgentTenant(request: NextRequest): string {
  requireSynthetic();
  const tenantId = parseCommandTenant(request.nextUrl.searchParams.get("tenantId"));
  if (!allowedCommandTenant(tenantId)) throw new CommandProtocolError(403, "Tenant não permitido.");
  if (!authorizedCommandAgent(request, tenantId)) throw new CommandProtocolError(401, "Agente não autorizado.");
  return tenantId;
}
