"use client";

import { useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";

type MappingRow = { id: string; source: string; target: string };

const fieldClass = "w-full rounded-lg border border-white/20 bg-[#1b1b20] px-3 py-2 text-sm text-[#f5f0e7] focus:border-[#ffb03f] focus:outline-none";

export function DemoSetupForm() {
  const [clientName, setClientName] = useState("");
  const [sourceType, setSourceType] = useState("api");
  const [jobName, setJobName] = useState("");
  const [stgTable, setStgTable] = useState("");
  const [mapping, setMapping] = useState<MappingRow[]>([{ id: "first", source: "", target: "" }]);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  function updateRow(id: string, field: "source" | "target", value: string) {
    setMapping((rows) => rows.map((row) => row.id === id ? { ...row, [field]: value } : row));
    setFeedback(null);
  }

  function validate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanClient = clientName.trim();
    const cleanJob = jobName.trim();
    const cleanTable = stgTable.trim();
    if (cleanClient.length < 2) { setFeedback({ ok: false, text: "Informe o nome do cliente com pelo menos 2 caracteres." }); return; }
    if (cleanJob.length < 2) { setFeedback({ ok: false, text: "Informe o nome do job com pelo menos 2 caracteres." }); return; }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(cleanTable)) { setFeedback({ ok: false, text: "A tabela STG deve começar com letra ou _ e conter apenas letras, números e _." }); return; }
    if (mapping.some((row) => !row.source.trim() || !row.target.trim())) { setFeedback({ ok: false, text: "Preencha todos os campos de origem e destino do mapping." }); return; }
    const targets = mapping.map((row) => row.target.trim().toLowerCase());
    if (new Set(targets).size !== targets.length) { setFeedback({ ok: false, text: "Cada campo de destino deve aparecer uma vez no mapping." }); return; }
    setFeedback({ ok: true, text: `Rascunho validado localmente: ${cleanClient} · ${sourceType.toUpperCase()} · ${cleanJob} → ${cleanTable} · ${mapping.length} campo(s). Nada foi salvo ou executado.` });
  }

  return (
    <section className="brand-admin-panel p-4 md:p-6" aria-labelledby="demo-setup-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="brand-admin-section-kicker">CADASTRO DO ZERO</p><h2 id="demo-setup-title" className="mt-1 text-xl font-semibold">Cliente, fonte, job e mapping</h2><p className="mt-2 text-sm text-[#b9b6b1]">Preencha um rascunho local para testar as validações antes de desenhar o flow.</p></div>
        <span className="rounded-full border border-[#87bedb]/30 bg-[#87bedb]/10 px-3 py-1 text-xs font-semibold text-[#87bedb]">SIMULAÇÃO</span>
      </div>
      <form onSubmit={validate} className="mt-5 space-y-5" noValidate>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Nome do cliente" id="demo-client" value={clientName} onChange={(value) => { setClientName(value); setFeedback(null); }} placeholder="Cliente Exemplo" />
          <div><label htmlFor="demo-source" className="mb-1.5 block text-xs font-medium text-[#b9b6b1]">Fonte fictícia</label><select id="demo-source" value={sourceType} onChange={(event) => { setSourceType(event.target.value); setFeedback(null); }} className={fieldClass}><option value="api">API REST</option><option value="file">Arquivo</option><option value="database">Banco de dados</option></select></div>
          <Field label="Nome do job" id="demo-job" value={jobName} onChange={(value) => { setJobName(value); setFeedback(null); }} placeholder="Extrair pedidos" />
          <Field label="Tabela STG" id="demo-stg" value={stgTable} onChange={(value) => { setStgTable(value); setFeedback(null); }} placeholder="tbSTG_Pedidos" />
        </div>
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-base font-semibold">Mapping de campos</h3><p className="mt-1 text-xs text-[#b9b6b1]">Exemplo: id → CodigoPedido. Nenhuma tabela real é consultada.</p></div><button type="button" onClick={() => { setMapping((rows) => [...rows, { id: crypto.randomUUID(), source: "", target: "" }]); setFeedback(null); }} className="inline-flex items-center gap-1 rounded-lg border border-white/20 px-3 py-2 text-xs hover:border-[#ffb03f]"><Plus className="size-4" />Adicionar campo</button></div>
          <div className="mt-3 space-y-2">{mapping.map((row, index) => <div key={row.id} className="grid gap-2 rounded-xl border border-white/10 bg-[#1b1b20] p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.5rem]"><div><label htmlFor={`mapping-source-${row.id}`} className="mb-1 block text-xs text-[#b9b6b1]">Origem {index + 1}</label><input id={`mapping-source-${row.id}`} value={row.source} onChange={(event) => updateRow(row.id, "source", event.target.value)} className={fieldClass} placeholder="id" /></div><div><label htmlFor={`mapping-target-${row.id}`} className="mb-1 block text-xs text-[#b9b6b1]">Destino {index + 1}</label><input id={`mapping-target-${row.id}`} value={row.target} onChange={(event) => updateRow(row.id, "target", event.target.value)} className={fieldClass} placeholder="CodigoPedido" /></div><button type="button" disabled={mapping.length === 1} onClick={() => { setMapping((rows) => rows.filter((item) => item.id !== row.id)); setFeedback(null); }} className="self-end rounded-lg border border-white/15 p-2 text-[#b9b6b1] hover:border-[#ff9186] hover:text-[#ff9186] disabled:opacity-40" aria-label={`Remover mapping ${index + 1}`}><Trash2 className="size-4" /></button></div>)}</div>
        </div>
        <div className="flex flex-wrap items-center gap-3"><button type="submit" className="rounded-xl bg-[#ffb03f] px-4 py-2 text-sm font-semibold text-[#242326] hover:bg-[#ffc16a]">Validar rascunho</button><p className="text-xs text-[#b9b6b1]">Sem persistência, credenciais ou conexão real.</p></div>
        {feedback && <p role={feedback.ok ? "status" : "alert"} className={`rounded-xl border p-3 text-sm ${feedback.ok ? "border-[#8cd7ae]/35 bg-[#8cd7ae]/10 text-[#8cd7ae]" : "border-[#ff9186]/35 bg-[#ff9186]/10 text-[#ff9186]"}`}>{feedback.text}</p>}
      </form>
    </section>
  );
}

function Field({ label, id, value, onChange, placeholder }: { label: string; id: string; value: string; onChange: (value: string) => void; placeholder: string }) {
  return <div><label htmlFor={id} className="mb-1.5 block text-xs font-medium text-[#b9b6b1]">{label}</label><input id={id} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className={fieldClass} /></div>;
}
