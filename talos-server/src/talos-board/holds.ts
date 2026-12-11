import { ASSIGNMENT_LIMITS as LIMITS } from "./limits";
import { keptReason } from "./paths";
import { DONE } from "./shapes";
import type { Board, Change, Note, Refusal, Task } from "./shapes";
import { appliesTo, taskOf } from "./tasks";
import { waitingFor } from "./waits";
import { durationMs } from "./workflow";

const refuse = (code: string, reason: string): { refused: Refusal } => ({ refused: { code, reason } });
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= LIMITS.maxTextLength;

const withTask = (board: Board, changed: Task): Board => ({ ...board, tasks: board.tasks.map((task) => (task.id === changed.id ? changed : task)) });

export const isHeld = (task: Task): boolean => task.heldBecause !== undefined;

// One try at a step: failed or refused (ok false) counts toward a hold, a good
// one starts the count again. Two in a row hold the task for a person. `why` is
// what the last failure said. A task already held keeps its first reason.
export const countTry = (board: Board, taskId: string, step: string, ok: boolean, why = ""): Change => {
  const task = taskOf(board, taskId);
  if (!task) return refuse("unknown-task", `there is no task ${taskId}`);
  if (!(step in board.workflow.steps)) return refuse("unknown-step", `there is no step ${step}`);
  const failures = ok ? 0 : (task.tries[step] ?? 0) + 1;
  const reason = `${step} failed ${failures} times in a row${why.trim() === "" ? "" : `; the last said: ${keptReason(why.trim())}`}`.slice(0, LIMITS.maxTextLength);
  const isNowHeld = !ok && failures >= LIMITS.maxFailedTries;
  const heldBecause = task.heldBecause ?? (isNowHeld ? reason : undefined);
  return { board: withTask(board, { ...task, tries: { ...task.tries, [step]: failures }, ...(heldBecause !== undefined && { heldBecause }) }) };
};

// A person lets a held task go on: the hold is cleared and every count starts
// again. The why stays on the task as a note, so the next worker can read it.
export const release = (board: Board, taskId: string, by: string, why: string, atIso: string): Change => {
  const task = taskOf(board, taskId);
  if (!task) return refuse("unknown-task", `there is no task ${taskId}`);
  if (!isHeld(task)) return refuse("not-held", `${taskId} isn't held`);
  if (!isText(by) || !isText(why)) return refuse("invalid", `a release says who and why, each in up to ${LIMITS.maxTextLength} characters`);
  if (!isText(atIso)) return refuse("invalid", "a release says when");
  const { heldBecause: _cleared, ...rest } = task;
  const note: Note = { task: taskId, by, atIso, text: why };
  const released = withTask(board, { ...rest, tries: {}, releasedAtIso: atIso });
  return { board: { ...released, notes: [...released.notes, note] } };
};

// When the task's wait at its step began: it arrived there, was added there, or
// was last released, whichever is latest. Undefined when none is known.
const waitingSince = (task: Task): number | undefined => {
  const arrived = [...task.history].reverse().find((visit) => visit.move === task.step)?.atIso;
  const times = [arrived, task.addedAtIso, task.releasedAtIso].flatMap((iso) => (iso === undefined || Number.isNaN(Date.parse(iso)) ? [] : [Date.parse(iso)]));
  return times.length === 0 ? undefined : Math.max(...times);
};

// Tasks that have waited at a wait step past its `deadline` are held for a
// person, with why. A deadline only ever holds: it never sends the signal, so
// it can't approve anything. Release starts the wait's clock again.
export const holdOverdue = (board: Board, nowIso: string): Board => {
  const now = Date.parse(nowIso);
  const reasonFor = (task: Task): string | undefined => {
    const step = board.workflow.steps[task.step];
    const limitMs = durationMs(step?.deadline);
    if (step === undefined || limitMs === undefined || task.step === DONE || isHeld(task) || !appliesTo(step, task)) return undefined;
    const since = waitingSince(task);
    const waits = waitingFor(board, task.id);
    if (since === undefined || waits.length === 0 || !(now - since > limitMs)) return undefined;
    return `waited at ${task.step} past its ${step.deadline} deadline: ${waits.join("; ")}`.slice(0, LIMITS.maxTextLength);
  };
  return board.tasks.reduce((soFar, task) => {
    const heldBecause = reasonFor(task);
    return heldBecause === undefined ? soFar : withTask(soFar, { ...task, heldBecause });
  }, board);
};
