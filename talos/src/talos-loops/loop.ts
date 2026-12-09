// What each check of a loop decides: run it, skip a run, or end the loop at
// its limit. No side effects here; check.ts runs and saves.
import { dueTimesBetween, parseCron } from "./cron";
import { LOOP_LIMITS } from "./limits";

export type LoopLimit = { runs: number } | { untilMs: number };
// All the rules need. A restart moves startedAtMs; an edit keeps it.
export type LoopTiming = { schedule: string; limit: LoopLimit; startedAtMs: number };
// name: unique among the loops kept in one folder, and its file's name.
// job: what to run each time, in the program's own shape.
export type Loop<Job> = LoopTiming & { name: string; job: Job };

// busy: what it runs on was still working. unreadable: what to run couldn't
// be read. missed: runs came due while nothing was checking.
export type SkipReason = "busy" | "unreadable";
export type LoopRun =
  | { atMs: number; outcome: "ran" }
  | { atMs: number; outcome: "skipped"; reason: SkipReason }
  | { atMs: number; outcome: "skipped"; reason: "missed"; missedRuns: number }
  | { atMs: number; outcome: "ended" };

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LOOP_MS = LOOP_LIMITS.maxDays * DAY_MS;

// Why the schedule or limit isn't allowed, or null.
export const loopProblem = ({ schedule, limit, startedAtMs }: LoopTiming): string | null => {
  if (!parseCron(schedule)) return `"${schedule}" isn't a cron schedule (like "*/30 * * * *")`;
  if ("runs" in limit) {
    const { runs } = limit;
    const isRunsAllowed = Number.isInteger(runs) && runs >= 1 && runs <= LOOP_LIMITS.maxRuns;
    return isRunsAllowed ? null : `a loop's runs must be 1 to ${LOOP_LIMITS.maxRuns}`;
  }
  const lastsMs = limit.untilMs - startedAtMs;
  if (lastsMs <= 0) return "the loop's end is already past";
  return lastsMs > MAX_LOOP_MS ? `a loop can last at most ${LOOP_LIMITS.maxDays} days` : null;
};

// A restart moves startedAtMs, so only the runs after it count.
const runsSinceStart = (loop: LoopTiming, history: readonly LoopRun[]): LoopRun[] => history.filter((run) => run.atMs >= loop.startedAtMs);

export const ranRunCount = (loop: LoopTiming, history: readonly LoopRun[]): number =>
  runsSinceStart(loop, history).filter((run) => run.outcome === "ran").length;

export const hasLoopEnded = (loop: LoopTiming, history: readonly LoopRun[]): boolean => runsSinceStart(loop, history).some((run) => run.outcome === "ended");

// A loop limited by runs has no end time, so a check looks at most 7 days ahead.
const lastAllowedMs = (loop: LoopTiming, nowMs: number): number => ("untilMs" in loop.limit ? loop.limit.untilMs : nowMs + MAX_LOOP_MS);

// Null: none within its limit (for a runs limit, within the next 7 days), or
// it has ended.
export const nextRunMs = (loop: LoopTiming, history: readonly LoopRun[], nowMs: number): number | null => {
  const cron = parseCron(loop.schedule);
  if (!cron || hasLoopEnded(loop, history)) return null;
  return dueTimesBetween(cron, nowMs, lastAllowedMs(loop, nowMs))[0] ?? null;
};

// skipReason: why a run due now can't run, or null when it can.
export type LoopCheck = { loop: LoopTiming; history: readonly LoopRun[]; lastCheckMs: number; nowMs: number; skipReason: SkipReason | null };

// Returns the runs one check adds to the history. Checks come every few
// seconds, so a run due more than lateAfterMs ago means nothing was checking.
export const checkLoop = ({ loop, history, lastCheckMs, nowMs, skipReason }: LoopCheck): LoopRun[] => {
  const cron = parseCron(loop.schedule);
  if (!cron || hasLoopEnded(loop, history)) return [];
  const windowStartMs = Math.max(lastCheckMs, loop.startedAtMs);
  const windowEndMs = Math.min(nowMs, lastAllowedMs(loop, nowMs));
  const dueTimes = dueTimesBetween(cron, windowStartMs, windowEndMs);
  const missedTimes = dueTimes.filter((dueMs) => nowMs - dueMs > LOOP_LIMITS.lateAfterMs);
  const hasRunDueNow = dueTimes.length > missedTimes.length;
  const missed: LoopRun[] = missedTimes.length > 0 ? [{ atMs: nowMs, outcome: "skipped", reason: "missed", missedRuns: missedTimes.length }] : [];
  const thisRun: LoopRun[] = !hasRunDueNow ? [] : skipReason === null ? [{ atMs: nowMs, outcome: "ran" }] : [{ atMs: nowMs, outcome: "skipped", reason: skipReason }];
  const added = [...missed, ...thisRun];
  const isPastEnd = "untilMs" in loop.limit && nowMs >= loop.limit.untilMs;
  const isOutOfRuns = "runs" in loop.limit && ranRunCount(loop, [...history, ...added]) >= loop.limit.runs;
  return isPastEnd || isOutOfRuns ? [...added, { atMs: nowMs, outcome: "ended" }] : added;
};
