import { LIMITS } from "./limits";

// A session's loop (see "loop" in docs/GLOSSARY.md), as its machine keeps it
// and as the page shows and changes it.
export type LoopLimit = { runs: number } | { untilMs: number };
// A file is read again before every run, so editing it changes the next run.
// isFromPage: the page chose the file, so it's checked before every run.
export type LoopMessage = { text: string } | { file: string; isFromPage?: true };

// busy: the session was still working, on the last run or anything else.
// unreadable-file: the message file was missing, empty or unreadable.
// machine-off: the run came due while the machine was asleep or off.
export type SkipReason = "busy" | "unreadable-file";
export type LoopRun =
  | { atMs: number; outcome: "sent" }
  | { atMs: number; outcome: "skipped"; reason: SkipReason }
  | { atMs: number; outcome: "skipped"; reason: "machine-off"; missedRuns: number }
  | { atMs: number; outcome: "ended" };

// isCut: the message is longer than the page is sent, so the page can't change
// it: saving what it has would lose the rest.
export type LoopShown = {
  message: { text: string; isCut?: true } | { file: string };
  schedule: string;
  limit: LoopLimit;
  startedAtMs: number;
  sentRuns: number;
  hasEnded: boolean;
  // Null: none within its limit. The machine works it out, in its own time.
  nextRunMs: number | null;
  // The latest, oldest first.
  recentRuns: LoopRun[];
};

// What the page asks for. A file has to be in a folder with file access on,
// which the machine checks. Without a message, the loop keeps its own.
export const LOOP_ACTIONS = ["start", "edit", "restart"] as const;
export type LoopAction = (typeof LOOP_ACTIONS)[number];
export type LoopChangeMessage = { text: string } | { file: string };
export type LoopChange = { action: LoopAction; message?: LoopChangeMessage; schedule: string; limit: LoopLimit };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isTextUpTo = (value: unknown, maxLength: number): value is string => typeof value === "string" && value.length <= maxLength;

// Only the shape: whether it's allowed is the machine's to say (its loopProblem).
export const readLoopLimit = (value: unknown): LoopLimit | null => {
  if (!isRecord(value)) return null;
  if (isNumber(value.runs)) return { runs: value.runs };
  return isNumber(value.untilMs) ? { untilMs: value.untilMs } : null;
};

export const readLoopRun = (value: unknown): LoopRun | null => {
  if (!isRecord(value) || !isNumber(value.atMs)) return null;
  const { atMs, outcome, reason, missedRuns } = value;
  if (outcome === "sent" || outcome === "ended") return { atMs, outcome };
  if (outcome !== "skipped") return null;
  if (reason === "busy" || reason === "unreadable-file") return { atMs, outcome, reason };
  return reason === "machine-off" && isNumber(missedRuns) ? { atMs, outcome, reason, missedRuns } : null;
};

const readShownMessage = (value: unknown): LoopShown["message"] | null => {
  if (!isRecord(value)) return null;
  if (isTextUpTo(value.text, LIMITS.maxLoopTextLength)) return { text: value.text, ...(value.isCut === true && { isCut: true as const }) };
  return isTextUpTo(value.file, LIMITS.maxPathLength) ? { file: value.file } : null;
};

export const readLoopShown = (value: unknown): LoopShown | null => {
  if (!isRecord(value) || !Array.isArray(value.recentRuns)) return null;
  const { schedule, startedAtMs, sentRuns, hasEnded, nextRunMs } = value;
  const message = readShownMessage(value.message);
  const limit = readLoopLimit(value.limit);
  const recentRuns = value.recentRuns.slice(-LIMITS.maxLoopRunsShown).flatMap((run) => readLoopRun(run) ?? []);
  if (!message || !limit || !isTextUpTo(schedule, LIMITS.maxScheduleLength) || !isNumber(startedAtMs) || !isNumber(sentRuns)) return null;
  if (typeof hasEnded !== "boolean" || !(nextRunMs === null || isNumber(nextRunMs))) return null;
  return { message, schedule, limit, startedAtMs, sentRuns, hasEnded, nextRunMs, recentRuns };
};

const readChangeMessage = (value: unknown): LoopChangeMessage | null => {
  if (!isRecord(value)) return null;
  if (isTextUpTo(value.text, LIMITS.maxLoopTextLength)) return { text: value.text };
  return isTextUpTo(value.file, LIMITS.maxPathLength) ? { file: value.file } : null;
};

export const readLoopChange = (value: unknown): LoopChange | null => {
  if (!isRecord(value)) return null;
  const { schedule } = value;
  const action = LOOP_ACTIONS.find((known) => known === value.action);
  const limit = readLoopLimit(value.limit);
  if (!action || !limit || !isTextUpTo(schedule, LIMITS.maxScheduleLength)) return null;
  if (value.message === undefined) return action === "start" ? null : { action, schedule, limit };
  const message = readChangeMessage(value.message);
  return message && { action, message, schedule, limit };
};
