export type ProgressEvent = { type: string; at: string; jobName?: string };
export type ProgressRun = { state: string; plannedJobs?: string[]; events: ProgressEvent[] };

/** A count of completed sample jobs, never a time estimate or ETL progress. */
export function summarizeLocalExtractProgress(run: ProgressRun) {
  const planned = Array.isArray(run.plannedJobs) ? run.plannedJobs.length : 0;
  const finished = run.events.filter((event) => event.type === "job_finished").length;
  const lastJobEvent = [...run.events].reverse().find((event) =>
    event.type === "job_started" || event.type === "job_finished" || event.type === "job_failed");
  const runningJob = run.state === "running" && lastJobEvent?.type === "job_started" ? lastJobEvent : null;
  return { planned, finished: Math.min(planned, finished), runningJob };
}
