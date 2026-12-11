import { lockHolder } from "./claims";
import { DONE } from "./shapes";
import type { Board, Step, Task } from "./shapes";
import { ancestorsOf, appliesTo } from "./tasks";
import { lateRequirements, tickingStep, waitingFor } from "./waits";

// What one looping worker may work on. Each part given narrows it, and a task
// must match every part given: `tasks` names tasks (and with `children`, all the
// tasks under them), `steps` the steps they are at, `types` their types.
export type Scope = { tasks?: string[]; children?: boolean; steps?: string[]; types?: string[] };

// How a task's step gets done: by a worker (who may read or edit), by a command
// the caller runs, by a signal the caller sends, or not at all because the step
// isn't for this task (the board skips it).
export type How =
  | { kind: "worker"; can: "read" | "edit" }
  | { kind: "run"; command: string }
  | { kind: "wait"; signal: string }
  | { kind: "skipped" }
  | { kind: "unknown" };

// `scopeChanged` is set when requirements a worker owns were added after the
// ticking step: that isn't a wait (the task can go; the board sends it back to
// the ticking step), only something for whoever runs the loop to know.
export type Next = { id: string; title: string; type: string; step: string; how: How; waitingFor: string[]; scopeChanged?: string; heldBecause?: string; claimedBy?: string };

export const inScope = (board: Board, task: Task, scope: Scope): boolean => {
  const { tasks, children, steps, types } = scope;
  const isNamed = tasks === undefined || tasks.includes(task.id) || (children === true && ancestorsOf(board, task.id).some((above) => tasks.includes(above.id)));
  return isNamed && (steps === undefined || steps.includes(task.step)) && (types === undefined || types.includes(task.type));
};

const howOf = (step: Step | undefined, task: Task): How => {
  if (step === undefined) return { kind: "unknown" };
  if (!appliesTo(step, task)) return { kind: "skipped" };
  if (step.worker !== undefined) return { kind: "worker", can: step.worker };
  if (step.run !== undefined) return { kind: "run", command: step.run };
  return step.wait !== undefined ? { kind: "wait", signal: step.wait } : { kind: "unknown" };
};

// What a claim would run into besides the waits: another task holding the step's lock.
const lockWait = (board: Board, task: Task, step: Step | undefined, how: How): string[] => {
  const holder = step?.lock === undefined || how.kind === "skipped" || task.claim !== undefined ? undefined : lockHolder(board, step.lock, task.id);
  return holder === undefined ? [] : [`lock ${step!.lock} is held by ${holder.id}`];
};

const scopeChange = (board: Board, task: Task): string | undefined => {
  const late = lateRequirements(board, task.id);
  const ticking = tickingStep(board);
  return late.length === 0 || ticking === undefined ? undefined : `scope changed: ${late.map((requirement) => requirement.id).join(", ")} added after ${ticking}`;
};

// Each open task in the scope, in the order the board has them: where it is, how
// its step is done, and what it waits for (empty means it can go), so a loop
// doesn't pick up a task only to find that out.
export const nextFor = (board: Board, scope: Scope): Next[] =>
  board.tasks
    .filter((task) => task.step !== DONE && inScope(board, task, scope))
    .map((task) => {
      const step = board.workflow.steps[task.step];
      const how = howOf(step, task);
      const scopeChanged = scopeChange(board, task);
      return {
        id: task.id,
        title: task.title,
        type: task.type,
        step: task.step,
        how,
        waitingFor: [...waitingFor(board, task.id), ...lockWait(board, task, step, how)],
        ...(scopeChanged !== undefined && { scopeChanged }),
        ...(task.heldBecause !== undefined && { heldBecause: task.heldBecause }),
        ...(task.claim !== undefined && { claimedBy: task.claim.by }),
      };
    });
