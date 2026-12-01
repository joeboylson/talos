// What each check of a loop decides: send a run, skip one, or end the loop at
// its limit. No side effects here; loop-runner.ts sends and saves.
import { LIMITS, type LoopLimit, type LoopMessage, type LoopRun, type SkipReason } from "talos-shared";
import { dueTimesBetween, parseCron } from "./cron";
import { LOOP_LATE_MS } from "./constants";

export type Loop = { sessionName: string; message: LoopMessage; schedule: string; limit: LoopLimit; startedAtMs: number };

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LOOP_MS = LIMITS.maxLoopDays * DAY_MS;

export const loopProblem = (loop: Loop): string | null => {
  if ("text" in loop.message && !loop.message.text.trim()) return "the loop's message is empty";
  if ("file" in loop.message && !loop.message.file.startsWith("/")) return `the loop's message file needs its full path, not ${loop.message.file}`;
  if (!parseCron(loop.schedule)) return `"${loop.schedule}" isn't a cron schedule (like "*/30 * * * *")`;
  if ("runs" in loop.limit) {
    const { runs } = loop.limit;
    const isRunsAllowed = Number.isInteger(runs) && runs >= 1 && runs <= LIMITS.maxLoopRuns;
    return isRunsAllowed ? null : `a loop's runs must be 1 to ${LIMITS.maxLoopRuns}`;
  }
  const lastsMs = loop.limit.untilMs - loop.startedAtMs;
  if (lastsMs <= 0) return "the loop's end is already past";
  return lastsMs > MAX_LOOP_MS ? `a loop can last at most ${LIMITS.maxLoopDays} days` : null;
};

// A restart moves startedAtMs, so only the runs after it count.
const runsSinceStart = (loop: Loop, history: readonly LoopRun[]): LoopRun[] => history.filter((run) => run.atMs >= loop.startedAtMs);

export const sentRunCount = (loop: Loop, history: readonly LoopRun[]): number =>
  runsSinceStart(loop, history).filter((run) => run.outcome === "sent").length;

export const hasLoopEnded = (loop: Loop, history: readonly LoopRun[]): boolean => runsSinceStart(loop, history).some((run) => run.outcome === "ended");

// A loop limited by runs has no end time, so a check looks at most 7 days ahead.
const lastAllowedMs = (loop: Loop, nowMs: number): number => ("untilMs" in loop.limit ? loop.limit.untilMs : nowMs + MAX_LOOP_MS);

export const nextRunMs = (loop: Loop, history: readonly LoopRun[], nowMs: number): number | null => {
  const cron = parseCron(loop.schedule);
  if (!cron || hasLoopEnded(loop, history)) return null;
  return dueTimesBetween(cron, nowMs, lastAllowedMs(loop, nowMs))[0] ?? null;
};

// skipReason: why a run due now can't be sent, or null when it can.
export type LoopCheck = { loop: Loop; history: readonly LoopRun[]; lastCheckMs: number; nowMs: number; skipReason: SkipReason | null };

// Returns the runs one check adds to the history. Checks come every few
// seconds, so a run due more than LOOP_LATE_MS ago means the machine was
// asleep or off.
export const checkLoop = ({ loop, history, lastCheckMs, nowMs, skipReason }: LoopCheck): LoopRun[] => {
  const cron = parseCron(loop.schedule);
  if (!cron || hasLoopEnded(loop, history)) return [];
  const windowStartMs = Math.max(lastCheckMs, loop.startedAtMs);
  const windowEndMs = Math.min(nowMs, lastAllowedMs(loop, nowMs));
  const dueTimes = dueTimesBetween(cron, windowStartMs, windowEndMs);
  const missedTimes = dueTimes.filter((dueMs) => nowMs - dueMs > LOOP_LATE_MS);
  const hasRunDueNow = dueTimes.length > missedTimes.length;
  const missed: LoopRun[] = missedTimes.length > 0 ? [{ atMs: nowMs, outcome: "skipped", reason: "machine-off", missedRuns: missedTimes.length }] : [];
  const thisRun: LoopRun[] = !hasRunDueNow ? [] : skipReason === null ? [{ atMs: nowMs, outcome: "sent" }] : [{ atMs: nowMs, outcome: "skipped", reason: skipReason }];
  const added = [...missed, ...thisRun];
  const isPastEnd = "untilMs" in loop.limit && nowMs >= loop.limit.untilMs;
  const isOutOfRuns = "runs" in loop.limit && sentRunCount(loop, [...history, ...added]) >= loop.limit.runs;
  return isPastEnd || isOutOfRuns ? [...added, { atMs: nowMs, outcome: "ended" }] : added;
};
