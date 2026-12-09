// The pure part: the night as lines to read.
import { windowAt } from "../../index";
import { clockText } from "../kit/kit";
import type { JobRun } from "./batch";

const usageNote = (run: JobRun): string =>
  Object.entries(run.usage)
    .map(([name, usage]) => `${name} ${Math.floor(windowAt(usage.limits["five-hour"]!, run.atMs).percent)}%`)
    .join(", ");

const moveLine = (run: JobRun, before: JobRun | undefined): string[] => {
  if (run.reason === "moved") return [`        → ${run.account}: ${before?.account} reached its limit`];
  if (run.reason === "moved-back") return [`        → back to ${run.account}: its limit reset`];
  return [];
};

export const nightLines = (runs: readonly JobRun[]): string[] =>
  runs.flatMap((run, index) => [
    ...moveLine(run, runs[index - 1]),
    `${clockText(run.atMs)}  ${run.chapter.padEnd(26)} on ${run.account.padEnd(7)} 5-hour: ${usageNote(run)}`,
  ]);
