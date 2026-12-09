// What study-plan prints: the reminders it turned down, when each starts, and
// the week as a calendar.
import { showTime } from "../kit/time";
import type { WeekResult } from "./plan";

export const showWeek = ({ refused, firstRuns, runs }: WeekResult): string[] => [
  ...refused.map(({ name, problem }) => `not planned: ${name}: ${problem}`),
  "",
  ...firstRuns.map(({ name, atMs }) => `${name.padEnd(12)} first ${atMs === null ? "never, within its limit" : showTime(atMs)}`),
  "",
  ...runs.map(({ reminder, run }) => {
    const what = run.outcome === "ran" ? reminder.job : "done: reached its limit";
    return `${showTime(run.atMs)}  ${reminder.name.padEnd(12)} ${what}`;
  }),
];
