"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { DraftPrevalidation, MappingSchemaReview, type DraftValidationItem } from "./PipelinesDraftValidation";

type Kind = "tenant" | "source" | "job" | "mapping";

export function PipelinesDraftPrecheck({ tenantId, kind, name, config, id, revision }: {
  tenantId: string;
  kind: Kind;
  name: string;
  config: Record<string, unknown>;
  id?: string;
  revision?: number;
}) {
  const signature = JSON.stringify({ tenantId, kind, name, config, id, revision });
  const [checked, setChecked] = useState<{ signature: string; item: DraftValidationItem } | null>(null);
  const [error, setError] = useState<{ signature: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => { request.current?.abort(); };
  }, [signature]);

  async function check() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/pipelines/config-drafts/validation", {
        method: "POST", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, kind, name, config, ...(id ? { id, revision } : {}) }),
      });
      const payload: { tenantId?: string; item?: DraftValidationItem; error?: string } = await response.json().catch(() => ({}));
      if (!response.ok || payload.tenantId !== tenantId || payload.item?.kind !== kind) throw new Error(payload.error ?? "Não foi possível pré-validar este rascunho.");
      if (!controller.signal.aborted) setChecked({ signature, item: payload.item });
    } catch (cause) {
      if (!controller.signal.aborted) setError({ signature, message: cause instanceof Error ? cause.message : "Falha na pré-validação." });
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }

  const item = checked?.signature === signature ? checked.item : null;
  const tone = item?.status === "valid_draft" ? "text-[#a7dbb9]" : item?.status === "invalid_draft" || item?.status === "missing_reference" ? "text-[#ffb3aa]" : "text-[#ffcb7f]";
  const label = item?.status === "valid_draft" ? "Referências coerentes" : item?.status === "invalid_draft" ? "Precisa de correção" : item?.status === "missing_reference" ? "Referência ausente" : "Banco não verificado";

  return <section aria-label="Pré-validação antes de salvar" className="space-y-2 rounded-lg border border-white/10 bg-[#19191d] p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="font-semibold text-[#f5f0e7]">Pré-validar esta revisão</h3><p className="mt-1 text-[#92918f]">Compara metadados disponíveis sem salvar, publicar ou executar a carga.</p></div>
      <button type="button" onClick={() => void check()} disabled={busy || !tenantId} className="inline-flex items-center gap-1.5 rounded-lg border border-[#ffb03f]/45 px-3 py-2 font-semibold text-[#ffcb7f] disabled:opacity-40">
        {busy && <LoaderCircle className="size-3.5 animate-spin" />}{busy ? "Verificando..." : "Pré-validar"}
      </button>
    </div>
    {error?.signature === signature && <p role="alert" className="text-[#ffb3aa]">{error.message}</p>}
    {item && <div role="status" className="space-y-1"><p className={`font-semibold ${tone}`}>{label} nesta revisão.</p>
      {item.issues.map((issue, index) => <p key={`${issue.code}-${index}`} className="text-[#d2cec7]">{issue.message}</p>)}
      {item.status === "valid_draft" && <p className="text-[#92918f]">Metadados coerentes não comprovam a execução nem liberam publicação.</p>}
    </div>}
    {item?.kind === "mapping" && <MappingSchemaReview item={item} />}
    {item?.kind === "job" && <DraftPrevalidation item={item} />}
  </section>;
}
