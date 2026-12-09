// study-plan's week, worked out with talos-loops' rules alone: no files, no
// timers. Each reminder is checked once a minute, as a real checker would, and
// what each check adds is its history.
import { checkLoop, loopProblem, nextRunMs, type Loop, type LoopLimit, type LoopRun } from "../../index";
import { at } from "../kit/time";

export type PlannedReminder = { name: string; job: string; schedule: string; runs?: number; until?: string };
export type Plan = { startsAt: string; reminders: PlannedReminder[] };

export type Reminder = Loop<string>;
export type Refused = { name: string; problem: string };
export type WeekResult = {
  refused: Refused[];
  // Each reminder's first run, as known when the week starts.
  firstRuns: { name: string; atMs: number | null }[];
  // Every run, in time order, with its reminder.
  runs: { reminder: Reminder; run: LoopRun }[];
};

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const WEEK_DAYS = 7;

const limitOf = ({ runs, until }: PlannedReminder): LoopLimit => (until === undefined ? { runs: runs ?? 0 } : { untilMs: at(until) });

export const readPlan = (plan: Plan): { reminders: Reminder[]; refused: Refused[] } => {
  const startedAtMs = at(plan.startsAt);
  const all = plan.reminders.map(
    (planned): Reminder => ({ name: planned.name, job: planned.job, schedule: planned.schedule, limit: limitOf(planned), startedAtMs }),
  );
  const refused = all.flatMap((reminder) => {
    const problem = loopProblem(reminder);
    return problem ? [{ name: reminder.name, problem }] : [];
  });
  return { reminders: all.filter((reminder) => !loopProblem(reminder)), refused };
};

// One reminder through the week, a check a minute. Everyone's free, so every
// run due runs.
const runsOver = (reminder: Reminder, startMs: number, endMs: number): LoopRun[] => {
  const checkTimes = Array.from({ length: Math.floor((endMs - startMs) / MINUTE_MS) }, (_, index) => startMs + (index + 1) * MINUTE_MS);
  return checkTimes.reduce<LoopRun[]>(
    (history, nowMs) => [...history, ...checkLoop({ loop: reminder, history, lastCheckMs: nowMs - MINUTE_MS, nowMs, skipReason: null })],
    [],
  );
};

export const planWeek = (plan: Plan): WeekResult => {
  const startMs = at(plan.startsAt);
  const { reminders, refused } = readPlan(plan);
  const firstRuns = reminders.map((reminder) => ({ name: reminder.name, atMs: nextRunMs(reminder, [], startMs) }));
  const runs = reminders
    .flatMap((reminder) => runsOver(reminder, startMs, startMs + WEEK_DAYS * DAY_MS).map((run) => ({ reminder, run })))
    .sort((a, b) => a.run.atMs - b.run.atMs);
  return { refused, firstRuns, runs };
};
