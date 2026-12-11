import { canChange } from "./fhir";
import { isHeld } from "./holds";
import { ASSIGNMENT_LIMITS as LIMITS } from "./limits";
import { keptReason } from "./paths";
import { DONE } from "./shapes";
import type { Board, Change, Refusal, Task } from "./shapes";
import { taskOf } from "./tasks";
import { waitingFor } from "./waits";

const refuse = (code: string, reason: string): { refused: Refusal } => ({ refused: { code, reason } });
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= LIMITS.maxTextLength;
const isTime = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value));
const withTask = (board: Board, changed: Task): Board => ({ ...board, tasks: board.tasks.map((task) => (task.id === changed.id ? changed : task)) });
const withoutClaim = (task: Task): Task => {
  const { claim: _ended, ...rest } = task;
  return rest;
};

// The task that holds a lock: one with a claim, at a step that has this lock.
// `except` leaves a task out, so a task isn't kept from its own step by itself.
export const lockHolder = (board: Board, lock: string, except?: string): Task | undefined =>
  board.tasks.find((task) => task.id !== except && task.claim !== undefined && task.step !== DONE && board.workflow.steps[task.step]?.lock === lock);

// A step's lock is held while another task at a step with the same lock has a
// claim: they share something (a folder, a deploy) that only one may use at a time.
export const lockHeld = (board: Board, lock: string, except?: string): boolean => lockHolder(board, lock, except) !== undefined;

// One claim per task: `by` takes the step until `untilIso`, and `assignment` is
// the one it was given out as, if the caller makes one. A task that is held, still
// waiting, or at a step whose lock another task's claim holds can't be claimed.
export const claim = (board: Board, taskId: string, by: string, untilIso: string, assignment?: string): Change => {
  const task = taskOf(board, taskId);
  if (task === undefined) return refuse("unknown-task", `there is no task ${taskId}`);
  if (task.step === DONE) return refuse("done", `${taskId} is done already`);
  if (!isText(by)) return refuse("invalid", `a claim says who, in up to ${LIMITS.maxTextLength} characters`);
  if (!isTime(untilIso)) return refuse("invalid", "a claim says until when, as a time");
  if (assignment !== undefined && !isText(assignment)) return refuse("invalid", `an assignment is up to ${LIMITS.maxTextLength} characters`);
  if (task.claim !== undefined) return refuse("claimed", `${taskId} is claimed by ${task.claim.by} until ${task.claim.untilIso}`);
  if (isHeld(task)) return refuse("held", `${taskId} is held (${task.heldBecause}); a person has to release it`);
  const waits = waitingFor(board, taskId);
  if (waits.length > 0) return refuse("waiting", `${taskId} is waiting: ${waits.join("; ")}`);
  const lock = board.workflow.steps[task.step]?.lock;
  const holder = lock === undefined ? undefined : lockHolder(board, lock, taskId);
  if (lock !== undefined && holder !== undefined) return refuse("locked", `${task.step} shares the lock ${lock} with ${holder.step}, and ${holder.id} has a claim there`);
  return { board: withTask(board, { ...task, claim: { by, ...(assignment !== undefined && { assignment }), untilIso } }) };
};

// An assignment that won't be reported on any more: FHIR status cancelled, ended
// at `atIso`. `rejectedBecause` is for a report that was refused (it is what the
// suggestions count). One that is finished already can't change, so only the
// reason is kept on it; one the board doesn't have is left out.
export const cancelAssignment = (board: Board, assignmentId: string, atIso: string, rejectedBecause?: string): Board => ({
  ...board,
  assignments: board.assignments.map((each) => {
    if (each.fhir.id !== assignmentId) return each;
    const why = rejectedBecause === undefined ? undefined : keptReason(rejectedBecause).slice(0, LIMITS.maxTextLength);
    const fhir = canChange(each.fhir.status, "cancelled")
      ? { ...each.fhir, status: "cancelled" as const, ...(each.fhir.executionPeriod !== undefined && { executionPeriod: { ...each.fhir.executionPeriod, end: atIso } }), ...(why !== undefined && { statusReason: { text: why } }) }
      : each.fhir;
    return { ...each, fhir, ...(why !== undefined && { rejectedBecause: why }) };
  }),
});

// The task without its claim, and the assignment the claim named cancelled (if it is
// still open), so a late report can't be taken for it and the task never has two
// open assignments once it is given out again.
const endClaim = (board: Board, task: Task, atIso: string): Board => {
  const named = task.claim?.assignment;
  const reopened = withTask(board, withoutClaim(task));
  return named === undefined ? reopened : cancelAssignment(reopened, named, atIso);
};

// A claim handed back without a report (the report was refused, or the claimer gave
// up) at `atIso`, which is when its assignment ends.
export const unclaim = (board: Board, taskId: string, atIso: string): Change => {
  const task = taskOf(board, taskId);
  if (task === undefined) return refuse("unknown-task", `there is no task ${taskId}`);
  if (!isTime(atIso)) return refuse("invalid", "handing a claim back needs the time now");
  return task.claim === undefined ? refuse("not-claimed", `${taskId} isn't claimed`) : { board: endClaim(board, task, atIso) };
};

// A claim that ran out with no report reopens its task, and its assignment is
// cancelled. (A report ends its own claim: see applyOutcome.) A claim whose time
// can't be read has run out too.
export const expireClaims = (board: Board, nowIso: string): Change => {
  if (!isTime(nowIso)) return refuse("invalid", "expiring claims needs the time now");
  const now = Date.parse(nowIso);
  const hasExpired = (task: Task): boolean => task.claim !== undefined && !(Date.parse(task.claim.untilIso) > now);
  return { board: board.tasks.filter(hasExpired).reduce((soFar, task) => endClaim(soFar, task, nowIso), board) };
};
