// A board: a pipeline, its tasks, the assignments given out for them, and
// notes. Every change is a pure function: a board in, and the next board or a
// refusal out. Whoever uses it keeps the board, and passes in the time.
import { DECISION_PATTERN, FINDING_PATTERN, canChange, isOpen, reportProblems, type FhirTask } from "./fhir";
import { ASSIGNMENT_LIMITS as LIMITS } from "./limits";
import { findStep, readPipeline, stepAfter, type Pipeline, type Step, type TaskStatus } from "./pipeline";

// heldBecause: its step failed too many times in a row, and it waits for a person.
// countsFrom: tries before this many assignments were made don't count toward
// the next hold (a person released it then).
// enteredAt: how many assignments there were when it last moved into its step;
// work done in that step before then doesn't count as done now.
export type Task = { id: string; title: string; description: string; step: string; status: TaskStatus; heldBecause?: string; countsFrom?: number; enteredAt?: number };
// isAccepted: whoever gives out the work has looked at the report.
// rejectedBecause: they found it finished but not right, so it counts as a
// failed try (its report stays as it was sent).
export type Assignment = { task: string; step: string; fhir: FhirTask; isAccepted: boolean; rejectedBecause?: string };
export type Note = { task: string; by: string; atIso: string; text: string };
export type Board = { pipeline: Pipeline; tasks: Task[]; assignments: Assignment[]; notes: Note[] };

export const REFUSAL_CODES = ["no-such-task", "no-such-step", "no-such-assignment", "taken", "has-open-assignment", "needs-confirm", "not-worked", "held", "wrong-status", "bad-report", "invalid"] as const;
export type RefusalCode = (typeof REFUSAL_CODES)[number];
export type Refusal = { code: RefusalCode; reason: string };
export type Change = { board: Board } | { refused: Refusal };

const refuse = (code: RefusalCode, reason: string): Change => ({ refused: { code, reason } });
const isId = (value: unknown): value is string => typeof value === "string" && /^[\w.-]+$/.test(value) && value.length <= LIMITS.maxIdLength;
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

export const createBoard = (pipeline: Pipeline): Board => ({ pipeline, tasks: [], assignments: [], notes: [] });

// A board saved earlier, or why it can't be read. Only its outline is checked:
// it's the program's own file.
export const readBoard = (value: unknown): Board | { problem: string } => {
  if (typeof value !== "object" || value === null) return { problem: "a board is an object" };
  const { pipeline, tasks, assignments, notes } = value as Record<string, unknown>;
  const read = readPipeline(pipeline);
  if ("problem" in read) return read;
  if (![tasks, assignments, notes].every(Array.isArray)) return { problem: "a board has lists of tasks, assignments and notes" };
  return { pipeline: read, tasks: tasks as Task[], assignments: assignments as Assignment[], notes: notes as Note[] };
};

const taskOf = (board: Board, id: string) => board.tasks.find((task) => task.id === id);
const assignmentOf = (board: Board, id: string) => board.assignments.find(({ fhir }) => fhir.id === id);
const openAssignmentOf = (board: Board, taskId: string) => board.assignments.find(({ task, fhir }) => task === taskId && isOpen(fhir.status));
const withTask = (board: Board, changed: Task): Board => ({ ...board, tasks: board.tasks.map((task) => (task.id === changed.id ? changed : task)) });
const withAssignment = (board: Board, changed: Assignment): Board => ({
  ...board,
  assignments: board.assignments.map((assignment) => (assignment.fhir.id === changed.fhir.id ? changed : assignment)),
});
const withNote = (board: Board, note: Note): Board => ({ ...board, notes: [...board.notes, note] });

// A new task starts in the first step.
export const addTask = (board: Board, { id, title, description }: Pick<Task, "id" | "title" | "description">): Change => {
  if (!isId(id) || !isText(title) || !isText(description)) return refuse("invalid", "a task needs an id (letters, numbers, . - _), a title and a description");
  if (taskOf(board, id)) return refuse("taken", `there's already a task ${id}`);
  const first = board.pipeline.steps[0]!;
  return { board: { ...board, tasks: [...board.tasks, { id, title, description, step: first.name, status: first.status }] } };
};

// Anywhere, forward or back. Going into a step with another status needs a yes
// that the task meets what that step needs; without one, it stays.
export const moveTask = (board: Board, id: string, to: string, { isConfirmed }: { isConfirmed: boolean }): Change => {
  const task = taskOf(board, id);
  const step = findStep(board.pipeline, to);
  if (!task) return refuse("no-such-task", `there's no task ${id}`);
  if (!step) return refuse("no-such-step", `there's no step ${to}`);
  if (openAssignmentOf(board, id)) return refuse("has-open-assignment", `${id} is still being worked on; cancel that first`);
  if (task.status !== step.status && !isConfirmed) {
    return refuse("needs-confirm", `${id}'s status would change from ${task.status} to ${step.status}. To enter ${to}, a task needs: ${step.needs}`);
  }
  return { board: withTask(board, { ...task, step: step.name, status: step.status, enteredAt: board.assignments.length }) };
};

// The next assignment's id: never one used before on this board.
const nextAssignmentId = (board: Board): string => `a${board.assignments.length + 1}`;

// One open assignment per task, only in a step that's worked, and not while
// the task waits for a person.
export const assign = (board: Board, taskId: string, { by, to, atIso }: { by: string; to: string; atIso: string }): Change => {
  const task = taskOf(board, taskId);
  if (!task) return refuse("no-such-task", `there's no task ${taskId}`);
  const step = findStep(board.pipeline, task.step)!;
  if (!step.isWorked) return refuse("not-worked", `nobody works on tasks in ${step.name}`);
  if (task.heldBecause) return refuse("held", `${taskId} waits for a person: ${task.heldBecause}`);
  if (openAssignmentOf(board, taskId)) return refuse("has-open-assignment", `${taskId} already has an open assignment`);
  const fhir: FhirTask = {
    resourceType: "Task",
    id: nextAssignmentId(board),
    status: "requested",
    intent: "order",
    businessStatus: { text: step.name },
    focus: { reference: `Task/${taskId}` },
    requester: { display: by },
    owner: { display: to },
    authoredOn: atIso,
  };
  return { board: { ...board, assignments: [...board.assignments, { task: taskId, step: step.name, fhir, isAccepted: false }] } };
};

const changeStatus = (board: Board, id: string, to: FhirTask["status"], change: (fhir: FhirTask) => FhirTask): Change => {
  const assignment = assignmentOf(board, id);
  if (!assignment) return refuse("no-such-assignment", `there's no assignment ${id}`);
  if (!canChange(assignment.fhir.status, to)) return refuse("wrong-status", `${id} is ${assignment.fhir.status}, so it can't be ${to}`);
  return { board: withAssignment(board, { ...assignment, fhir: change({ ...assignment.fhir, status: to }) }) };
};

export const startAssignment = (board: Board, id: string, atIso: string): Change => changeStatus(board, id, "in-progress", (fhir) => ({ ...fhir, executionPeriod: { start: atIso } }));

// Taken back before it's done: it no longer counts as a try.
export const cancelAssignment = (board: Board, id: string, reason: string, atIso: string): Change => {
  const cancelled = changeStatus(board, id, "cancelled", (fhir) => ({ ...fhir, statusReason: { text: reason }, executionPeriod: { start: fhir.executionPeriod?.start ?? atIso, end: atIso } }));
  return "board" in cancelled ? { board: withAssignment(cancelled.board, { ...assignmentOf(cancelled.board, id)!, isAccepted: true }) } : cancelled;
};

// Finished well: completed, and not rejected by whoever gave it out.
const isGood = (assignment: Assignment): boolean => assignment.fhir.status === "completed" && !assignment.rejectedBecause;

// Failed tries in a row at this step, the latest last. A good one ends the run.
const failedInARow = (board: Board, taskId: string, step: string): number => {
  const countsFrom = taskOf(board, taskId)?.countsFrom ?? 0;
  const tries = board.assignments.filter(
    (assignment, index) => index >= countsFrom && assignment.task === taskId && assignment.step === step && ["completed", "failed"].includes(assignment.fhir.status),
  );
  return tries.slice(tries.findLastIndex(isGood) + 1).length;
};

// Holds the task for a person once its step has failed too many times in a row.
const holdIfFailing = (board: Board, assignment: Assignment, lastWhy: string): Board => {
  const failures = failedInARow(board, assignment.task, assignment.step);
  if (failures < LIMITS.maxFailedTries) return board;
  const task = taskOf(board, assignment.task)!;
  return withTask(board, { ...task, heldBecause: `${assignment.step} failed ${failures} times in a row; the last said: ${lastWhy}`.slice(0, LIMITS.maxTextLength) });
};

// The finished assignment, as the one who did it reports it. A second failure
// in a row at one step holds the task for a person.
export const reportAssignment = (board: Board, id: string, sent: unknown): Change => {
  const assignment = assignmentOf(board, id);
  if (!assignment) return refuse("no-such-assignment", `there's no assignment ${id}`);
  const step: Step = findStep(board.pipeline, assignment.step) ?? { name: assignment.step, status: "in-progress", needs: "", rules: "", isWorked: true, needsChecks: false, needsDecision: false };
  const unknownTasks = findingsOf(sent as FhirTask).filter(({ task }) => !taskOf(board, task)).map(({ task }) => `a finding names ${task}, and there's no such task`);
  const unknownSendBacks = sendBackStepsOf(sent as FhirTask).filter((name) => !findStep(board.pipeline, name)).map((name) => `the decision sends back to ${name}, and there's no such step`);
  const problems = [...reportProblems(sent, assignment.fhir, step), ...unknownTasks, ...unknownSendBacks];
  if (problems.length > 0) return refuse("bad-report", `the report wasn't saved. Fix: ${problems.join("; ")}`);
  const fhir = sent as FhirTask;
  const reported = withAssignment(board, { ...assignment, fhir });
  return { board: fhir.status === "failed" ? holdIfFailing(reported, { ...assignment, fhir }, fhir.statusReason?.text ?? "") : reported };
};

const sendBackStepsOf = (fhir: FhirTask): string[] =>
  (Array.isArray(fhir?.output) ? fhir.output : []).filter((o) => o?.type?.text === "decision").flatMap((o) => {
    const step = String(o.valueString).match(DECISION_PATTERN)?.[1];
    return step ? [step] : [];
  });

// The report's findings: which task each is for, and what it says.
const findingsOf = (fhir: FhirTask) =>
  (Array.isArray(fhir?.output) ? fhir.output : []).filter((o) => o?.type?.text === "finding").flatMap((o) => {
    const task = String(o.valueString).match(FINDING_PATTERN)?.[1];
    return task ? [{ task, text: String(o.valueString).slice(task.length + 2) }] : [];
  });

// Whoever gives out the work has looked at this report. Its findings reach the
// tasks they name as notes, so work done on one task can tell another.
export const acceptReport = (board: Board, id: string): Change => {
  const assignment = assignmentOf(board, id);
  if (!assignment) return refuse("no-such-assignment", `there's no assignment ${id}`);
  if (isOpen(assignment.fhir.status)) return refuse("wrong-status", `${id} isn't finished yet`);
  // A rejection marks it accepted too, so this also stops a rejected report's findings.
  if (assignment.isAccepted) return refuse("wrong-status", `${id} was already looked at`);
  const atIso = assignment.fhir.executionPeriod?.end ?? assignment.fhir.authoredOn;
  const delivered = findingsOf(assignment.fhir)
    .filter(({ task }) => taskOf(board, task))
    .reduce((next, { task, text }) => withNote(next, { task, by: assignment.fhir.owner.display, atIso, text: `finding from ${assignment.task} (${id}): ${text}`.slice(0, LIMITS.maxTextLength) }), board);
  return { board: withAssignment(delivered, { ...assignment, isAccepted: true }) };
};

// Whoever gives out the work stops a task until a person looks, and says why:
// like work that keeps coming back finished but not right.
export const holdTask = (board: Board, id: string, { by, why, atIso }: { by: string; why: string; atIso: string }): Change => {
  const task = taskOf(board, id);
  if (!task) return refuse("no-such-task", `there's no task ${id}`);
  if (task.heldBecause) return refuse("held", `${id} is already held: ${task.heldBecause}`);
  if (!isText(why) || why.length > LIMITS.maxTextLength) return refuse("invalid", `a hold says why, in up to ${LIMITS.maxTextLength} characters`);
  return { board: withNote(withTask(board, { ...task, heldBecause: why }), { task: id, by, atIso, text: `held: ${why}` }) };
};

// Whoever gives out the work found a completed report not right (a check that
// didn't pass, say). It counts as a failed try, so the task is given out again,
// or held after too many in a row.
export const rejectReport = (board: Board, id: string, why: string): Change => {
  const assignment = assignmentOf(board, id);
  if (!assignment) return refuse("no-such-assignment", `there's no assignment ${id}`);
  if (assignment.fhir.status !== "completed" || assignment.rejectedBecause) return refuse("wrong-status", `only a completed report can be rejected, and ${id} is ${assignment.rejectedBecause ? "rejected already" : assignment.fhir.status}`);
  if (!isText(why) || why.length > LIMITS.maxTextLength) return refuse("invalid", `a rejection says why, in up to ${LIMITS.maxTextLength} characters`);
  const rejected = { ...assignment, isAccepted: true, rejectedBecause: why };
  return { board: holdIfFailing(withAssignment(board, rejected), rejected, why) };
};

// A person lets a held task be worked on again, and says why.
export const releaseTask = (board: Board, id: string, { by, why, atIso }: { by: string; why: string; atIso: string }): Change => {
  const task = taskOf(board, id);
  if (!task) return refuse("no-such-task", `there's no task ${id}`);
  if (!task.heldBecause) return refuse("wrong-status", `${id} isn't held`);
  // A fresh start: the failures before this don't count toward the next hold.
  const { heldBecause: _released, ...released } = task;
  return { board: withNote(withTask(board, { ...released, countsFrom: board.assignments.length }), { task: id, by, atIso, text: `released: ${why}` }) };
};

export const addNote = (board: Board, { task, by, atIso, text }: Note): Change => {
  if (!taskOf(board, task)) return refuse("no-such-task", `there's no task ${task}`);
  if (!isText(text) || text.length > LIMITS.maxTextLength) return refuse("invalid", `a note has up to ${LIMITS.maxTextLength} characters`);
  return { board: withNote(board, { task, by, atIso, text }) };
};

// Its step's work is done, and it waits to be moved on: its latest assignment
// finished well in the step it's still in, since it last moved there. One
// moved back into a step it finished before is worked on again.
const isWaitingToMove = (board: Board, task: Task): boolean => {
  const at = board.assignments.findLastIndex((assignment) => assignment.task === task.id);
  const latest = board.assignments[at];
  return latest !== undefined && at >= (task.enteredAt ?? 0) && latest.step === task.step && isGood(latest);
};

// What waits on whoever gives out the work: reports to look at, tasks to
// assign, and tasks held for a person.
export const whatsNext = (board: Board) => ({
  toCheck: board.assignments.filter(({ fhir, isAccepted }) => !isAccepted && !isOpen(fhir.status)),
  toAssign: board.tasks.filter(
    (task) => findStep(board.pipeline, task.step)?.isWorked && !task.heldBecause && !openAssignmentOf(board, task.id) && !isWaitingToMove(board, task),
  ),
  held: board.tasks.filter((task) => task.heldBecause),
});

// All whoever does an assignment needs: it, its task, its step's rules, what
// the next step needs, what earlier assignments said, and the notes.
export const briefingFor = (board: Board, id: string) => {
  const assignment = assignmentOf(board, id);
  if (!assignment) return null;
  const task = taskOf(board, assignment.task)!;
  const history = board.assignments
    .filter((earlier) => earlier.task === task.id && earlier.fhir.id !== id && !isOpen(earlier.fhir.status))
    .map(({ step, fhir }) => ({ assignment: fhir.id, step, status: fhir.status, ...(fhir.statusReason && { why: fhir.statusReason.text }), said: (fhir.output ?? []).map(({ type, valueString }) => `${type.text}: ${valueString}`) }));
  return {
    assignment: assignment.fhir,
    task: { id: task.id, title: task.title, description: task.description },
    step: findStep(board.pipeline, assignment.step),
    nextStepNeeds: stepAfter(board.pipeline, assignment.step)?.needs ?? null,
    history,
    notes: board.notes.filter((note) => note.task === task.id),
  };
};
