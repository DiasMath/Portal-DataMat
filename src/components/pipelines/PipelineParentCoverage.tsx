import type { ParentCoverage } from "@/lib/pipelines/local-api-preview";

export function PipelineParentCoverage({ coverage }: { coverage: ParentCoverage }) {
  return <div className="rounded-lg border border-[#ffb03f]/30 bg-[#ffb03f]/[.05] p-3 text-xs text-[#d2cec7]">
    <p className="font-semibold text-[#ffcb7f]">Cobertura parcial da prévia</p>
    <p className="mt-1 text-[#b9b6b1]">A leitura consultou apenas uma amostra dos registros pai. Estes números são respostas brutas da API; o total de linhas do DataFrame aparece separadamente. Não representam a carga integral.</p>
    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
      <div><dt className="text-[#92918f]">Pais recebidos</dt><dd className="font-mono tabular-nums text-[#f5f0e7]">{coverage.parentsObserved}</dd></div>
      <div><dt className="text-[#92918f]">Pais consultados</dt><dd className="font-mono tabular-nums text-[#f5f0e7]">{coverage.parentsQueried}</dd></div>
      <div><dt className="text-[#92918f]">Chamadas de filhos</dt><dd className="font-mono tabular-nums text-[#f5f0e7]">{coverage.childRequests}</dd></div>
      <div><dt className="text-[#92918f]">Filhos recebidos</dt><dd className="font-mono tabular-nums text-[#f5f0e7]">{coverage.childrenObserved}</dd></div>
    </dl>
  </div>;
}
