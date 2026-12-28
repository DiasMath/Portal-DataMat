"use client";

import { useState } from "react";
import { CheckCircle2, Plus, Trash2, X } from "lucide-react";

export type DraftKind = "schedule" | "source" | "job" | "mapping" | "stg" | "dw" | "gateway" | "alert";

export type DraftNodeData = {
  label: string;
  kind: DraftKind;
  config: Record<string, string>;
  mappings: Array<{ source: string; target: string }>;
} & Record<string, unknown>;

export type InspectorInventory = {
  tenantId: string;
  status: "available" | "stale" | "unavailable";
  jobs: Array<{ id: string; name: string; source: string | null; stgTable: string | null; mappingName: string | null }>;
  mappings: Array<{ id: string; name: string; fieldCount: number; sourceFields: string[]; targetFields: string[] }>;
};

const labels: Record<DraftKind, string> = {
  schedule: "Agendamento",
  source: "Fonte de dados",
  job: "Job",
  mapping: "Mapping",
  stg: "STG",
  dw: "DW",
  gateway: "Gateway Power BI",
  alert: "Aviso",
};

export function createDraftData(kind: DraftKind): DraftNodeData {
  const defaults: Record<DraftKind, Record<string, string>> = {
    schedule: { mode: "manual", time: "", timezone: "America/Sao_Paulo" },
    source: { type: "api", connection: "", object: "" },
    job: { mode: "extract_load", source: "" },
    mapping: {},
    stg: { table: "", writeMode: "upsert" },
    dw: { table: "", procedure: "" },
    gateway: { dataset: "", refreshMode: "after_flow" },
    alert: { channel: "telegram", recipient: "" },
  };
  return {
    label: labels[kind],
    kind,
    config: { ...defaults[kind] },
    mappings: kind === "mapping" ? [{ source: "", target: "" }] : [],
  };
}

export function validateDraftData(data: DraftNodeData): string[] {
  const issues: string[] = [];
  const value = (key: string) => (data.config[key] ?? "").trim();
  if (data.label.trim().length < 2) issues.push("Informe um nome com pelo menos 2 caracteres.");
  const requireField = (key: string, label: string) => {
    if (!value(key)) issues.push("Informe " + label + ".");
  };
  switch (data.kind) {
    case "schedule":
      requireField("mode", "o modo do gatilho");
      requireField("timezone", "o fuso horário");
      if (value("mode") === "daily" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value("time"))) issues.push("Informe a hora diária válida no formato HH:mm.");
      break;
    case "source":
      requireField("type", "o tipo da fonte");
      requireField("connection", "o nome da conexão");
      requireField("object", "o objeto, caminho ou endpoint");
      break;
    case "job":
      requireField("mode", "o modo de execução");
      requireField("source", "a origem do job");
      break;
    case "mapping": {
      if (data.mappings.length === 0) issues.push("Adicione pelo menos um par de campos.");
      const targets = new Set<string>();
      data.mappings.forEach((row, index) => {
        if (!row.source.trim() || !row.target.trim()) {
          issues.push("Preencha origem e destino do campo " + (index + 1) + ".");
        }
        const target = row.target.trim().toLocaleLowerCase("pt-BR");
        if (target && targets.has(target)) issues.push("O campo de destino " + row.target.trim() + " está duplicado.");
        targets.add(target);
      });
      break;
    }
    case "stg":
      requireField("table", "a tabela STG");
      requireField("writeMode", "o modo de gravação");
      break;
    case "dw":
      if (!value("table") && !value("procedure")) issues.push("Informe a tabela DW ou a procedure.");
      break;
    case "gateway":
      requireField("dataset", "o dataset Power BI");
      requireField("refreshMode", "o modo de atualização");
      break;
    case "alert":
      requireField("channel", "o canal de aviso");
      requireField("recipient", "o destinatário");
      break;
  }
  return issues;
}

const inputClass = "w-full rounded-lg border border-white/15 bg-[#17181c] px-3 py-2 text-sm text-[#f5f0e7] outline-none transition-colors placeholder:text-[#777672] focus:border-[#ffb03f]";

function Field({ label, value, onChange, placeholder, hint, type = "text" }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: string;
  type?: "text" | "time";
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-[#d2cec7]">{label}</span>
      <input type={type} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className={inputClass} />
      {hint && <span className="block text-[.6875rem] leading-relaxed text-[#92918f]">{hint}</span>}
    </label>
  );
}

function SelectField({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-[#d2cec7]">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} className={inputClass}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}

export function PipelineNodeInspector({ data, inventory, onChange, onClose, showVerify = true }: {
  data: DraftNodeData | null;
  inventory?: InspectorInventory | null;
  onChange: (next: DraftNodeData) => void;
  onClose: () => void;
  showVerify?: boolean;
}) {
  const [showIssues, setShowIssues] = useState(false);
  if (!data) {
    return (
      <section className="flex h-full min-h-0 flex-col bg-[#1e1f23]" aria-label="Configuração da etapa">
        <div className="border-b border-white/10 px-4 py-3">
          <p className="text-[.6875rem] font-semibold uppercase tracking-[.14em] text-[#ffb03f]">PROPRIEDADES</p>
          <h2 className="mt-1 text-sm font-semibold text-[#f5f0e7]">Selecione uma etapa</h2>
        </div>
        <p className="px-4 py-5 text-xs leading-relaxed text-[#a8a7a5]">Clique em um nó do canvas para configurar campos, mapping e validação.</p>
      </section>
    );
  }

  const configValue = (key: string) => data.config[key] ?? "";
  const updateConfig = (key: string, value: string) => onChange({
    ...data,
    config: { ...data.config, [key]: value },
  });
  const updateMapping = (index: number, key: "source" | "target", value: string) => onChange({
    ...data,
    mappings: data.mappings.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: value } : row),
  });
  const availableInventory = inventory?.status === "unavailable" ? null : inventory;
  const referenceMapping = data.kind === "mapping" ? availableInventory?.mappings.find((item) => item.name === data.label) : null;
  const suggestField = (key: "source" | "target", value: string) => {
    const index = data.mappings.findIndex((row) => !row[key].trim());
    if (index >= 0) updateMapping(index, key, value);
    else if (data.mappings.length < 40) onChange({ ...data, mappings: [...data.mappings, { source: key === "source" ? value : "", target: key === "target" ? value : "" }] });
  };
  const issues = showIssues ? validateDraftData(data) : [];

  return (
    <section className="flex h-full min-h-0 flex-col bg-[#1e1f23]" aria-label="Configuração da etapa">
      <div className="flex items-start justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="min-w-0">
          <p className="text-[.6875rem] font-semibold uppercase tracking-[.14em] text-[#ffb03f]">PROPRIEDADES / {labels[data.kind].toUpperCase()}</p>
          <h2 className="mt-1 truncate text-sm font-semibold text-[#f5f0e7]" title={data.label}>{data.label}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label="Fechar propriedades" className="rounded-md p-1 text-[#a8a7a5] hover:bg-white/10 hover:text-[#f5f0e7]"><X className="size-4" /></button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {availableInventory?.status === "stale" && <p role="status" className="rounded-lg border border-[#ffb03f]/25 bg-[#ffb03f]/[.05] px-3 py-2 text-[.6875rem] text-[#e2c79c]">Referências do inventário podem estar desatualizadas; confirme com a configuração local antes de operar.</p>}
        <Field label="Nome da etapa" value={data.label} onChange={(label) => onChange({ ...data, label })} placeholder={labels[data.kind]} />

        {data.kind === "schedule" && <>
          <SelectField label="Disparo" value={configValue("mode")} onChange={(value) => updateConfig("mode", value)} options={[{ value: "manual", label: "Somente manual" }, { value: "daily", label: "Todos os dias" }]} />
          {configValue("mode") === "daily" && <Field type="time" label="Horário diário" value={configValue("time")} onChange={(value) => updateConfig("time", value)} hint="Horário local do fuso configurado. O agendamento ainda não executa cargas." />}
          <Field label="Fuso horário" value={configValue("timezone")} onChange={(value) => updateConfig("timezone", value)} placeholder="America/Sao_Paulo" hint="Use um identificador IANA, como America/Sao_Paulo." />
        </>}

        {data.kind === "source" && <>
          <SelectField label="Tipo de fonte" value={configValue("type")} onChange={(value) => updateConfig("type", value)} options={[
            { value: "api", label: "API REST" }, { value: "database", label: "Banco de dados" }, { value: "file", label: "Arquivo" }, { value: "google_sheets", label: "Google Sheets" }, { value: "google_drive", label: "Google Drive" },
          ]} />
          <Field label="Conexão" value={configValue("connection")} onChange={(value) => updateConfig("connection", value)} placeholder="Nome da conexão cadastrada" hint="Use uma referência; credenciais não são digitadas neste rascunho." />
          <Field label="Objeto ou endpoint" value={configValue("object")} onChange={(value) => updateConfig("object", value)} placeholder="/pedidos ou tabela_origem" />
        </>}

        {data.kind === "job" && <>
          {availableInventory?.jobs.length ? <label className="block space-y-1.5 rounded-lg border border-[#87bedb]/25 bg-[#87bedb]/[.05] p-3"><span className="block text-xs font-semibold text-[#b4d5e5]">Job existente · referência somente leitura</span><select value={availableInventory.jobs.find((item) => item.name === data.config.jobRef)?.id ?? ""} onChange={(event) => { const job = availableInventory.jobs.find((item) => item.id === event.target.value); if (job) onChange({ ...data, label: job.name, config: { ...data.config, jobRef: job.name } }); }} className={inputClass}><option value="">Escolher job existente...</option>{availableInventory.jobs.map((job) => <option key={job.id} value={job.id}>{job.name}</option>)}</select><span className="block text-[.6875rem] text-[#92918f]">Vincula o nó ao nome do job local. Alterar o título visual depois não muda essa referência.</span></label> : null}
          <SelectField label="Modo do job" value={configValue("mode")} onChange={(value) => updateConfig("mode", value)} options={[
            { value: "extract_load", label: "Extrair e carregar" },
            { value: "extract_only", label: "Extrair sem inserir" },
            { value: "procedure_only", label: "Executar procedures" },
            { value: "export_excel", label: "Extrair e exportar Excel" },
          ]} />
          <Field label="Origem" value={configValue("source")} onChange={(value) => updateConfig("source", value)} placeholder="Fonte ou etapa anterior" />
        </>}

        {data.kind === "mapping" && <>
          {availableInventory?.mappings.length ? <div className="space-y-2 rounded-lg border border-[#87bedb]/25 bg-[#87bedb]/[.05] p-3"><label className="block space-y-1.5"><span className="block text-xs font-semibold text-[#b4d5e5]">Mapping existente · referência somente leitura</span><select value={availableInventory.mappings.find((item) => item.name === data.label)?.id ?? ""} onChange={(event) => { const mapping = availableInventory.mappings.find((item) => item.id === event.target.value); if (mapping) onChange({ ...data, label: mapping.name }); }} className={inputClass}><option value="">Escolher nome...</option>{availableInventory.mappings.map((mapping) => <option key={mapping.id} value={mapping.id}>{mapping.name}</option>)}</select></label><p className="text-[.6875rem] text-[#92918f]">Campos sugeridos abaixo; associe cada par manualmente. O rascunho não altera o mapping original.</p>
            {referenceMapping && <div className="grid gap-2 sm:grid-cols-2">{(["source", "target"] as const).map((key) => <div key={key}><p className="mb-1 text-[.6875rem] font-medium text-[#d2cec7]">{key === "source" ? "Campos de origem" : "Campos de destino"}</p><div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">{(key === "source" ? referenceMapping.sourceFields : referenceMapping.targetFields).slice(0, 20).map((field) => <button key={field} type="button" onClick={() => suggestField(key, field)} title={`Sugerir ${field} como campo de ${key === "source" ? "origem" : "destino"}`} className="rounded border border-white/15 bg-[#17181c] px-1.5 py-1 text-[.625rem] text-[#d2cec7] hover:border-[#ffb03f]/50">{field}</button>)}</div></div>)}</div>}
          </div> : null}
          <div className="flex items-center justify-between gap-2">
            <div><h3 className="text-xs font-medium text-[#d2cec7]">Campos mapeados</h3><p className="text-[.6875rem] text-[#92918f]">Origem → destino</p></div>
            <button type="button" disabled={data.mappings.length >= 40} onClick={() => onChange({ ...data, mappings: [...data.mappings, { source: "", target: "" }] })} className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2 py-1.5 text-xs text-[#f5f0e7] hover:border-[#ffb03f]/50 disabled:opacity-40"><Plus className="size-3.5" />Campo</button>
          </div>
          <div className="space-y-2">
            {data.mappings.map((row, index) => (
              <div key={index} className="rounded-lg border border-white/10 bg-[#19191d] p-2">
                <div className="mb-2 flex items-center justify-between"><span className="text-[.6875rem] text-[#92918f]">Campo {index + 1}</span><button type="button" aria-label={"Remover campo " + (index + 1)} onClick={() => onChange({ ...data, mappings: data.mappings.filter((_, rowIndex) => rowIndex !== index) })} className="text-[#92918f] hover:text-[#ff9186]"><Trash2 className="size-3.5" /></button></div>
                <div className="grid gap-2">
                  <Field label="Origem" value={row.source} onChange={(value) => updateMapping(index, "source", value)} placeholder="id" />
                  <Field label="Destino" value={row.target} onChange={(value) => updateMapping(index, "target", value)} placeholder="CodigoPedido" />
                </div>
              </div>
            ))}
          </div>
        </>}

        {data.kind === "stg" && <>
          <Field label="Tabela STG" value={configValue("table")} onChange={(value) => updateConfig("table", value)} placeholder="tbSTG_Pedidos" />
          <SelectField label="Modo de gravação" value={configValue("writeMode")} onChange={(value) => updateConfig("writeMode", value)} options={[
            { value: "upsert", label: "Inserir ou atualizar" }, { value: "append", label: "Acrescentar" }, { value: "replace", label: "Substituir" },
          ]} />
        </>}

        {data.kind === "dw" && <>
          <Field label="Tabela DW" value={configValue("table")} onChange={(value) => updateConfig("table", value)} placeholder="tbDW_Pedidos" />
          <Field label="Procedure" value={configValue("procedure")} onChange={(value) => updateConfig("procedure", value)} placeholder="sp_atualizar_pedidos" hint="Informe a tabela, a procedure ou ambas." />
        </>}

        {data.kind === "gateway" && <>
          <Field label="Dataset Power BI" value={configValue("dataset")} onChange={(value) => updateConfig("dataset", value)} placeholder="Nome ou ID do dataset" />
          <SelectField label="Atualização" value={configValue("refreshMode")} onChange={(value) => updateConfig("refreshMode", value)} options={[
            { value: "after_flow", label: "Após o flow" }, { value: "manual", label: "Somente manual" },
          ]} />
        </>}

        {data.kind === "alert" && <>
          <SelectField label="Canal" value={configValue("channel")} onChange={(value) => updateConfig("channel", value)} options={[
            { value: "telegram", label: "Telegram" }, { value: "email", label: "E-mail" },
          ]} />
          <Field label="Referência do destinatário" value={configValue("recipient")} onChange={(value) => updateConfig("recipient", value)} placeholder="Canal_operacao" hint="Use o nome interno de um canal cadastrado, sem endereço ou token." />
        </>}

        {showIssues && <div role={issues.length ? "alert" : "status"} className={"rounded-lg border p-3 text-xs leading-relaxed " + (issues.length ? "border-[#ff9186]/30 bg-[#ff9186]/[.06] text-[#ffb3aa]" : "border-[#8cd7ae]/30 bg-[#8cd7ae]/[.06] text-[#8cd7ae]")}>
          {issues.length ? <ul className="list-disc space-y-1 pl-4">{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul> : "Etapa preenchida para este rascunho."}
        </div>}
      </div>
      {showVerify && <div className="border-t border-white/10 px-4 py-3">
        <button type="button" onClick={() => setShowIssues(true)} className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#ffb03f]/40 px-3 py-2 text-xs font-semibold text-[#ffb03f] transition hover:bg-[#ffb03f]/10"><CheckCircle2 className="size-4" />Verificar etapa</button>
      </div>}
    </section>
  );
}
