// What a worker on a board step is told, and its report read back out of its
// reply. A reply with no report it can read is sent as a failed report, so the
// board counts the try and a task can't loop on a worker that never reports.
import type { WorkerReport } from "../workers";

// The worker sends the assignment back finished: it gets the assignment as it
// was given out, after the briefing (which says how to fill it in).
export const workerMessage = (briefing: string, assignment: unknown): string =>
  `${briefing}\n\nThe assignment you report on (send it back finished):\n\`\`\`json\n${JSON.stringify(assignment, null, 2)}\n\`\`\``;

const FENCED_JSON = /```json\s*\n([\s\S]*?)\n\s*```/g;

const lastJsonBlock = (reply: string): unknown => {
  const blocks = [...reply.matchAll(FENCED_JSON)].map((match) => match[1]!);
  try {
    return blocks.length === 0 ? null : JSON.parse(blocks.at(-1)!);
  } catch {
    return null;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const failedReport = (assignment: unknown, why: string, endIso: string): Record<string, unknown> => {
  const given = isRecord(assignment) ? assignment : {};
  const start = isRecord(given.executionPeriod) ? given.executionPeriod.start : endIso;
  return { ...given, status: "failed", statusReason: { text: why }, executionPeriod: { start, end: endIso }, output: [{ type: { text: "summary" }, valueString: `not done: ${why}` }] };
};

export const readWorkerReport = (ran: WorkerReport, assignment: unknown, endIso: string): unknown => {
  if (ran.outcome !== "finished") return failedReport(assignment, `the worker ${ran.outcome}${ran.cause ? ` (${ran.cause})` : ""}`, endIso);
  const report = lastJsonBlock(ran.reply);
  return isRecord(report) ? report : failedReport(assignment, "the worker's reply had no report in a json block", endIso);
};
