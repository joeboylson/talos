// How a loop reads for a person, shared by `talos sessions <session> loop`
// and attach's loop menu.
import type { LoopLimit, LoopMessage } from "talos-shared";
import { hasLoopEnded, LOOP_LIMITS, nextRunMs, ranRunCount, type LoopRun } from "../talos-loops";
import type { Loop } from "./loop";

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// A date alone means the end of that day, in local time.
export const parseUntil = (typed: string): number | null => {
  const parsedMs = DATE_ONLY.test(typed) ? new Date(`${typed}T23:59:59`).getTime() : new Date(typed).getTime();
  return Number.isNaN(parsedMs) ? null : parsedMs;
};

// Local time, to the minute: 2026-11-24 14:30.
export const formatTime = (ms: number): string => {
  const date = new Date(ms);
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
};

export const describeLimit = (limit: LoopLimit): string => ("runs" in limit ? `${limit.runs} runs` : `until ${formatTime(limit.untilMs)}`);

export const describeMessage = (message: LoopMessage): string => ("text" in message ? message.text : `file ${message.file}`);

export const describeOutcome = (run: LoopRun): string => {
  if (run.outcome === "ran") return "sent";
  if (run.outcome !== "skipped") return run.outcome;
  if (run.reason === "busy") return "skipped: the session was busy";
  if (run.reason === "missed") return `skipped ${run.missedRuns}: the machine was off`;
  return "skipped: couldn't read the message file";
};

const describeNextRun = (loop: Loop, history: readonly LoopRun[], nowMs: number): string => {
  if (hasLoopEnded(loop, history)) return "none: it reached its limit";
  const nextMs = nextRunMs(loop, history, nowMs);
  if (nextMs !== null) return formatTime(nextMs);
  // A runs limit has no end time, so nextRunMs only looks this far ahead; a later run still comes.
  return "runs" in loop.limit ? `not in the next ${LOOP_LIMITS.maxDays} days` : "none within its limit";
};

// Lined up for a person, or tab-separated for a script.
export const loopDetails = (loop: Loop, history: readonly LoopRun[], nowMs: number, isTerminal: boolean): string => {
  const rows = [
    ["message", describeMessage(loop.message)],
    ["schedule", loop.schedule],
    ["limit", `${describeLimit(loop.limit)}, ${ranRunCount(loop, history)} sent`],
    ["next run", describeNextRun(loop, history, nowMs)],
  ] as const;
  const labelWidth = Math.max(...rows.map(([label]) => label.length)) + 2;
  return rows.map(([label, value]) => (isTerminal ? `${label.padEnd(labelWidth)}${value}` : `${label}\t${value}`)).join("\n");
};

export const loopChangedLine = (loop: Loop, sessionName: string, history: readonly LoopRun[], nowMs: number): string =>
  hasLoopEnded(loop, history) ? `${sessionName}'s loop reached its limit` : `looping ${sessionName}: next run ${describeNextRun(loop, history, nowMs)}`;

// Attach's line after each run, with the next one's time: null until the
// history has a run it hadn't before.
export const loopNoteAfter = (loop: Loop, sessionName: string, oldHistory: readonly LoopRun[], newHistory: readonly LoopRun[], nowMs: number): string | null =>
  newHistory.length > oldHistory.length ? loopChangedLine(loop, sessionName, newHistory, nowMs) : null;
