import type { BoardTaskView } from "talos-shared";

// What a task waits for, said short for the page. The board says each one in
// words (talos-board's waits.ts); anything not known here is shown whole.
export type WaitKind = "signal" | "sub-tasks" | "person" | "question" | "task" | "other";
export type WaitShown = { kind: WaitKind; label: string };

const WAIT_PATTERNS: [WaitKind, RegExp][] = [
  ["signal", /^signal (.+) has not arrived$/],
  ["sub-tasks", /^sub-task (.+) is not done$/],
  ["person", /^(.+) has not ticked .+$/],
  ["question", /^question (\S+) blocks shipping/],
  ["task", /^(?:earlier sibling|task) (.+) is not done$/],
];

const readWait = (waiting: string): WaitShown => {
  const found = WAIT_PATTERNS.map(([kind, pattern]) => ({ kind, match: pattern.exec(waiting) })).find(({ match }) => match !== null);
  return found?.match ? { kind: found.kind, label: found.match[1]! } : { kind: "other", label: waiting };
};

// One per thing waited on: open sub-tasks are one count, and each owner who
// has ticks left is named once.
export const showWaits = (waitingFor: readonly string[]): WaitShown[] => {
  const read = waitingFor.map(readWait);
  const subTaskCount = read.filter(({ kind }) => kind === "sub-tasks").length;
  const others = read.filter(({ kind }) => kind !== "sub-tasks");
  const unique = others.filter((wait, index) => others.findIndex((other) => other.kind === wait.kind && other.label === wait.label) === index);
  return subTaskCount === 0 ? unique : [{ kind: "sub-tasks", label: String(subTaskCount) }, ...unique];
};

export const subTasksOf = (tasks: readonly BoardTaskView[], taskId: string): BoardTaskView[] => tasks.filter((task) => task.parent === taskId);

// A claim a manager holds reads "manager:<name>"; any other is a machine's.
const MANAGER_CLAIM = /^manager:(.+)$/;
export const readClaim = (claimedBy: string): { isManager: boolean; name: string } => {
  const manager = MANAGER_CLAIM.exec(claimedBy)?.[1];
  return manager === undefined ? { isManager: false, name: claimedBy } : { isManager: true, name: manager };
};
