import { briefingFor } from "./briefing";
import { claim } from "./claims";
import { isOpen } from "./fhir";
import { ASSIGNMENT_LIMITS as LIMITS } from "./limits";
import { DONE } from "./shapes";
import type { Assignment, Board, Refusal, Task } from "./shapes";
import { appliesTo, taskOf } from "./tasks";

// Who asked for the work: the board gives it out, the one who takes it owns it.
const REQUESTER = "board";

// `by` takes the step until `untilIso`. `facts` are what the caller gathered just
// now (by running the workflow's `facts` commands); the briefing marks them as facts.
export type Giving = { by: string; atIso: string; untilIso: string; facts?: Record<string, string> };

// The board with the step given out, the assignment made for it, and the briefing
// to send whoever does it.
export type Given = { board: Board; assignment: Assignment; briefing: string } | { refused: Refusal };

const refuse = (code: string, reason: string): { refused: Refusal } => ({ refused: { code, reason } });
const isTime = (value: unknown): boolean => typeof value === "string" && value.trim() !== "" && value.length <= LIMITS.maxTextLength && !Number.isNaN(Date.parse(value));

// Ids are never reused: one past the highest "a<number>" the board has seen, and
// assignments are never removed, so a cancelled one keeps its id.
const nextAssignmentId = (board: Board): string => {
  const used = board.assignments.flatMap((each) => {
    const digits = /^a(\d+)$/.exec(each.fhir.id)?.[1];
    return digits === undefined ? [] : [Number(digits)];
  });
  return `a${Math.max(0, ...used) + 1}`;
};

// It starts at once: the claim and the work begin together, so there is no
// "requested" stage left to see (it went requested -> in-progress in one go).
const assignmentFor = (id: string, task: Task, by: string, atIso: string): Assignment => ({
  task: task.id,
  step: task.step,
  fhir: {
    resourceType: "Task",
    id,
    status: "in-progress",
    intent: "order",
    businessStatus: { text: task.step },
    focus: { reference: `Task/${task.id}` },
    requester: { display: REQUESTER },
    owner: { display: by },
    authoredOn: atIso,
    executionPeriod: { start: atIso },
  },
  isAccepted: false,
});

// Gives a task's step to `by`: claims the task for them until `untilIso` and makes
// the assignment the claim names (a FHIR Task, in progress from `atIso`), with the
// briefing for the step. Refused, with the board as it was, when the step isn't one
// a worker does for this task (a run, a wait, or one the board skips), and when
// claiming it is refused (held, waiting, already claimed, or its lock is held), or
// when the task already has an assignment open, so it never has two at once.
export const giveStep = (board: Board, taskId: string, { by, atIso, untilIso, facts = {} }: Giving): Given => {
  const task = taskOf(board, taskId);
  if (task === undefined) return refuse("unknown-task", `there is no task ${taskId}`);
  if (task.step === DONE) return refuse("done", `${taskId} is done already`);
  const step = board.workflow.steps[task.step];
  if (step?.worker === undefined || !appliesTo(step, task)) return refuse("not-worker", `${task.step} isn't a step a worker does for ${taskId}: the board runs it, waits at it, or skips it`);
  if (!isTime(atIso)) return refuse("invalid", "an assignment is given at a time");

  const id = nextAssignmentId(board);
  const claimed = claim(board, taskId, by, untilIso, id);
  if ("refused" in claimed) return claimed;
  // A claim that ended (handed back or expired) cancels its assignment, so one still
  // open here was never ended: giving the step again would leave two for one task.
  const open = board.assignments.find((each) => each.task === taskId && isOpen(each.fhir.status));
  if (open !== undefined) return refuse("assignment-open", `${taskId} has assignment ${open.fhir.id} open already (${open.fhir.owner.display}, at ${open.step})`);

  const assignment = assignmentFor(id, task, by, atIso);
  const given: Board = { ...claimed.board, assignments: [...claimed.board.assignments, assignment] };
  const brief = briefingFor(given, taskId, facts);
  return "refused" in brief ? brief : { board: given, assignment, briefing: brief.briefing };
};
