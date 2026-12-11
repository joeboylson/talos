import { cancelAssignment, unclaim } from "./claims";
import { isOpen } from "./fhir";
import { countTry } from "./holds";
import { applyOutcome } from "./moves";
import { readReport } from "./reports";
import type { Assignment, Board, Refusal, Task } from "./shapes";
import { taskOf } from "./tasks";

// What taking a report did. A refusal comes with the board too: a report that was
// refused (not one that never counted, see below) is a failed try, and that is
// written to the board. `questions` are for a person and are never stored.
export type Reported = { board: Board; questions: string[] } | { board: Board; refused: Refusal };

// `by` is who is reporting (the claimer); `unfinished` is what the caller found
// by running the workflow's `unfinished` command, for a step that closes the task.
export type ReportFrom = { nowIso: string; by: string; unfinished?: boolean };

const isTime = (value: unknown): boolean => typeof value === "string" && !Number.isNaN(Date.parse(value));

// The assignment the report is for: the one the claim named, or without a claim
// the latest open one for this task at its step.
const assignmentFor = (board: Board, task: Task): Assignment | undefined => {
  const named = task.claim?.assignment;
  return named !== undefined
    ? board.assignments.find((each) => each.fhir.id === named)
    : [...board.assignments].reverse().find((each) => each.task === task.id && each.step === task.step && isOpen(each.fhir.status));
};

// Why the report can't be taken for this task at all: nothing is written, since
// it is the caller's mistake (or a claim that ran out), not a try at the step.
const notForThisTask = (task: Task, assignment: Assignment | undefined, from: ReportFrom): Refusal | undefined => {
  if (!isTime(from.nowIso)) return { code: "invalid", reason: "a report is taken at a time" };
  if (task.claim !== undefined && task.claim.by !== from.by) return { code: "not-claimer", reason: `${task.id} is claimed by ${task.claim.by}, not ${from.by}` };
  if (assignment === undefined) return { code: "no-assignment", reason: `${task.id} has no assignment open at ${task.step} to report on` };
  if (assignment.task !== task.id || assignment.step !== task.step) return { code: "wrong-assignment", reason: `assignment ${assignment.fhir.id} is for ${assignment.task} at ${assignment.step}, not ${task.id} at ${task.step}` };
  return isOpen(assignment.fhir.status) ? undefined : { code: "assignment-closed", reason: `assignment ${assignment.fhir.id} is ${assignment.fhir.status}, so it takes no report` };
};

const unclaimed = (board: Board, taskId: string, nowIso: string): Board => {
  const change = unclaim(board, taskId, nowIso);
  return "refused" in change ? board : change.board;
};

// A report that was refused is a failed try, counted the way a failed run is: two
// in a row hold the task. Its claim ends and its assignment is cancelled with the
// reason (the worker claims it again to try again), so it shows up as a correction.
// The assignment is cancelled first: ending the claim would cancel it without the reason.
const refusedTry = (board: Board, task: Task, assignment: Assignment, refusal: Refusal, nowIso: string): Reported => {
  const counted = countTry(board, task.id, task.step, false, refusal.reason);
  const cancelled = cancelAssignment("refused" in counted ? board : counted.board, assignment.fhir.id, nowIso, refusal.reason);
  return { board: unclaimed(cancelled, task.id, nowIso), refused: refusal };
};

// A worker's report taken all the way: read, applied to the task (the move, the
// ticks, spinoffs and follow-ups, the try counted, the claim ended), its notes
// added to the board, and the assignment kept as the report it came back as.
// Findings reach the tasks they name as notes. When the report can't be read or
// applied, the try is counted instead (applyOutcome counts the good ones itself).
export const applyReport = (board: Board, taskId: string, sent: unknown, from: ReportFrom): Reported => {
  const task = taskOf(board, taskId);
  if (task === undefined) return { board, refused: { code: "unknown-task", reason: `there is no task ${taskId}` } };
  const assignment = assignmentFor(board, task);
  const problem = notForThisTask(task, assignment, from);
  if (problem !== undefined || assignment === undefined) return { board, refused: problem ?? { code: "no-assignment", reason: `${taskId} has no assignment to report on` } };

  const read = readReport(board, taskId, sent, assignment.fhir, from.nowIso);
  if ("refused" in read) return refusedTry(board, task, assignment, read.refused, from.nowIso);

  const applied = applyOutcome(board, taskId, { ...read.outcome, ...(from.unfinished !== undefined && { unfinished: from.unfinished }) });
  if ("refused" in applied) return refusedTry(board, task, assignment, applied.refused, from.nowIso);

  return {
    board: {
      ...applied.board,
      notes: [...applied.board.notes, ...read.notes],
      assignments: applied.board.assignments.map((each) => (each.fhir.id === assignment.fhir.id ? { ...each, fhir: read.report, isAccepted: true } : each)),
    },
    questions: read.questions,
  };
};
