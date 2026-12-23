import { formatDate, formatDuration, statusLabel, type JobTimingView } from "./model";

function toTime(value: string | null): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

export function JobTimeline({ jobs }: { jobs: JobTimingView[] }) {
  const bounds = jobs.flatMap((job) => [toTime(job.startedAt), toTime(job.endedAt)]).filter((value): value is number => value !== null);
  const min = bounds.length ? Math.min(...bounds) : 0;
  const max = bounds.length ? Math.max(...bounds) : 0;
  const span = Math.max(1, max - min);

  if (!jobs.length) {
    return <p className="rounded-xl border border-dashed border-white/15 p-6 text-sm text-[#b9b6b1]">Nenhum tempo de job disponível nesta execução.</p>;
  }

  return (
    <div className="space-y-2" role="list" aria-label="Linha do tempo dos jobs">
      {jobs.map((job, index) => {
        const start = toTime(job.startedAt);
        const end = toTime(job.endedAt);
        const left = start == null ? 0 : ((start - min) / span) * 100;
        const width = start == null || end == null ? 0 : Math.max(0.8, ((end - start) / span) * 100);
        const color = job.status === "failed" ? "bg-[#ff9186]" : job.status === "running" ? "bg-[#87bedb]" : job.status === "success" ? "bg-[#8cd7ae]" : "bg-[#b9b6b1]";
        return (
          <div key={job.id ?? `${job.name}-${index}`} role="listitem" className="grid gap-2 rounded-xl border border-white/[.07] bg-[#1c1d21] px-3 py-2.5 lg:grid-cols-[minmax(13rem,24%)_minmax(0,1fr)_8rem] lg:items-center">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-[#f5f0e7]" title={job.name}>{job.name}</p>
              <p className="text-xs text-[#b9b6b1]">{statusLabel(job.status)} · {job.confidence === "measured" ? "tempo medido" : job.confidence === "derived" ? "tempo calculado" : "tempo não confirmado"}</p>
            </div>
            <div className="relative h-7 overflow-hidden rounded-md bg-[#303035]" title={`${formatDate(job.startedAt)} → ${formatDate(job.endedAt)}`}>
              {width > 0 ? <div className={`absolute top-1.5 h-4 rounded-sm ${color}`} style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%` }} /> : <span className="absolute inset-0 flex items-center px-2 text-xs text-[#b9b6b1]">{start == null ? "Início indisponível" : job.status === "running" ? "Em execução · fim ainda não observado" : "Início observado · fim não confirmado"}</span>}
            </div>
            <div className="text-left text-xs lg:text-right">
              <p className="font-semibold text-[#f5f0e7]">{formatDuration(job.totalSeconds)}</p>
              <p className="text-[#b9b6b1]">Extração {formatDuration(job.extractSeconds)}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
