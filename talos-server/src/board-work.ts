// Talos's side of a board: what the server does to a talos-board Board for each
// request, all pure (the board and the time in, the next board and an answer
// out). The routes read and save the board; this decides what changes.
import { WORKER_OWNER, type BoardHow, type BoardQuestion, type BoardStepView, type BoardSummary, type BoardTaskView, type BoardView, type StepGiven, type StepHandBack, type StepReport, type StepReported, type SuggestionShown } from "talos-shared";
import { openQuestions, shippingHolds } from "./board-questions";
import {
  DONE,
  accept,
  addTask,
  applyOutcome,
  applyReport,
  claim,
  countTry,
  expireClaims,
  giveStep,
  holdOverdue,
  nextFor,
  reject,
  release,
  signal,
  skipStep,
  taskOf,
  unclaim,
  waitingFor,
  type Board,
  type Change,
  type How,
  type NewTask,
  type Refusal,
  type Step,
  type Task,
} from "./talos-board";

// What a request did: the board to save (none: nothing changed) and the answer.
// A refusal can come with a board too: a refused report is a failed try, and
// that is written down.
export type Answer<T> = { ok: T } | { refused: Refusal };
export type Work<T> = { board?: Board; answer: Answer<T> };

// A claim lasts this long; one not reported by then reopens the task.
export const CLAIM_MS = 30 * 60_000;
// Moves the board makes on its own in one go, so a workflow that loops through
// waits whose signals have all arrived can't spin forever.
const MAX_SETTLE_MOVES = 500;
const BOARD_ACTOR = "board";

const refused = <T>(code: string, reason: string): Work<T> => ({ answer: { refused: { code, reason } } });
const fromChange = <T>(change: Change, ok: (board: Board) => T): Work<T> => ("refused" in change ? { answer: change } : { board: change.board, answer: { ok: ok(change.board) } });
const boardOr = (change: Change, fallback: Board): Board => ("refused" in change ? fallback : change.board);

// One move nobody has to work for: a step the task skips, or a wait whose
// signal has arrived. Undefined when there is none.
const nextOwnMove = (board: Board, atIso: string): Board | undefined => {
  const moves = nextFor(board, {}).flatMap((next) => {
    if (next.heldBecause !== undefined || next.claimedBy !== undefined) return [];
    if (next.how.kind === "skipped") return [skipStep(board, next.id, atIso)];
    if (next.how.kind !== "wait" || next.waitingFor.length > 0) return [];
    const forward = board.workflow.steps[next.step]!.next[0]!;
    return [applyOutcome(board, next.id, { move: forward, note: `signal ${next.how.signal} arrived`, proof: {}, by: BOARD_ACTOR, atIso })];
  });
  const moved = moves.find((change) => !("refused" in change));
  return moved === undefined || "refused" in moved ? undefined : moved.board;
};

// Before and after every change: claims that ran out reopen their tasks,
// skipped steps and arrived signals move their tasks on, and waits past their
// deadline are held.
export const settleBoard = (board: Board, nowIso: string): Board => {
  const settle = (now: Board, moves: number): Board => {
    const moved = moves < MAX_SETTLE_MOVES ? nextOwnMove(now, nowIso) : undefined;
    return moved === undefined ? now : settle(moved, moves + 1);
  };
  return holdOverdue(settle(boardOr(expireClaims(board, nowIso), board), 0), nowIso);
};

// Tasks held in `after` that weren't in `before`: each is a notice for the owner.
export const newlyHeld = (before: Board, after: Board): Task[] =>
  after.tasks.filter((task) => task.heldBecause !== undefined && taskOf(before, task.id)?.heldBecause === undefined);

export const howOf = (how: How): BoardHow => (how.kind === "worker" ? `worker-${how.can}` : how.kind);
const stepHow = (step: Step): BoardHow => (step.worker !== undefined ? `worker-${step.worker}` : step.run !== undefined ? "run" : step.wait !== undefined ? "wait" : "unknown");

export const summaryOf = (id: string, name: string, board: Board): BoardSummary => {
  const open = board.tasks.filter((task) => task.step !== DONE);
  return { id, name, tasks: board.tasks.length, open: open.length, held: open.filter((task) => task.heldBecause !== undefined).length, hasSuggestion: board.suggestions.pending !== undefined };
};

// `machineNames`: the owner's machines by id, so a claim shows who has it.
// A question that blocks shipping shows as something its task waits for.
export const viewOf = (id: string, name: string, board: Board, machineNames: Record<string, string>, questions: BoardQuestion[] = []): BoardView => {
  const open = new Map(nextFor(board, {}).map((next) => [next.id, next]));
  const steps: BoardStepView[] = board.workflow.order.map((stepName) => {
    const step = board.workflow.steps[stepName]!;
    return { name: stepName, how: stepHow(step), next: step.next, ...(step.wait !== undefined && { signal: step.wait }) };
  });
  const tasks: BoardTaskView[] = board.tasks.map((task) => {
    const next = open.get(task.id);
    const claimer = task.claim?.by;
    return {
      id: task.id,
      title: task.title,
      type: task.type,
      step: task.step,
      how: next === undefined ? "done" : howOf(next.how),
      ...(task.parent !== undefined && { parent: task.parent }),
      refs: task.refs,
      requirements: task.requirements.map(({ id: requirementId, text, owner, tickedBy }) => ({ id: requirementId, text, owner, isTicked: tickedBy !== undefined })),
      waitingFor: next === undefined ? [] : [...next.waitingFor, ...shippingHolds(board, questions, task.id)],
      ...(task.heldBecause !== undefined && { heldBecause: task.heldBecause }),
      ...(claimer !== undefined && { claimedBy: machineNames[claimer] ?? claimer }),
      history: task.history.map(({ step, move, atIso, note, sentBack, spinoffs = [], followups = [] }) => ({
        step,
        move,
        atIso,
        ...(note !== undefined && { note }),
        ...(sentBack === true && { isSentBack: true as const }),
        spinoffs: spinoffs.map((found) => found.title),
        followups: followups.map((found) => found.title),
      })),
      notes: board.notes.filter((note) => note.task === task.id).map(({ by, atIso, text }) => ({ by, atIso, text })),
    };
  });
  const { setup, facts } = board.workflow;
  const { pending } = board.suggestions;
  return { id, name, steps, tasks, questions: openQuestions(questions), ...(pending !== undefined && { suggestion: pending }), ...(setup !== undefined && { setup }), ...(facts !== undefined && { facts }) };
};

export const addBoardTask = (board: Board, input: NewTask, nowIso: string): Work<{ id: string; step: string }> =>
  fromChange(addTask(board, { ...input, atIso: nowIso }), (added) => ({ id: input.id, step: taskOf(added, input.id)!.step }));

export const signalTask = (board: Board, taskId: string, name: string, by: string, nowIso: string): Work<{ id: string }> =>
  fromChange(signal(board, taskId, name, { by, atIso: nowIso }), () => ({ id: taskId }));

export const releaseTask = (board: Board, taskId: string, by: string, why: string, nowIso: string): Work<{ id: string }> =>
  fromChange(release(board, taskId, by, why, nowIso), () => ({ id: taskId }));

// A signed-in person ticks for every owner but the worker: each owner's ticks
// are one answer at the task's step, as that owner. All or none.
export const tickTask = (board: Board, taskId: string, ticks: Record<string, string>, by: string, nowIso: string): Work<{ id: string; step: string }> => {
  const task = taskOf(board, taskId);
  if (task === undefined) return refused("unknown-task", `there is no task ${taskId}`);
  const requirementIds = Object.keys(ticks);
  const unknown = requirementIds.filter((id) => !task.requirements.some((requirement) => requirement.id === id));
  if (unknown.length > 0) return refused("unknown-requirement", `${taskId} has no requirement ${unknown.join(", ")}`);
  const ownerOf = (id: string): string => task.requirements.find((requirement) => requirement.id === id)!.owner;
  const workers = requirementIds.filter((id) => ownerOf(id) === WORKER_OWNER);
  if (workers.length > 0) return refused("not-owner", `a worker ticks ${workers.join(", ")} in its report, not a person`);
  const owners = [...new Set(requirementIds.map(ownerOf))];
  const step = board.workflow.steps[task.step];
  if (step === undefined) return refused("unknown-step", `${taskId} is at ${task.step}, which the workflow doesn't have`);
  // Anywhere else a tick would be an outcome that moves the task on in a worker's place.
  if (step.ticks !== true) return refused("not-ticking", `${taskId} is at ${task.step}, which isn't a step that ticks`);
  if (task.claim !== undefined) return refused("claimed", `${taskId} is being worked on; tick once its step is reported`);
  const ticked = owners.reduce<Change>((change, owner) => {
    if ("refused" in change) return change;
    const own = Object.fromEntries(requirementIds.filter((id) => ownerOf(id) === owner).map((id) => [id, ticks[id]!]));
    return applyOutcome(change.board, taskId, { move: step.next[0]!, note: `${by} ticked ${Object.keys(own).join(", ")}`, proof: {}, ticks: own, by: owner, atIso: nowIso });
  }, { board });
  return fromChange(ticked, (after) => ({ id: taskId, step: taskOf(after, taskId)!.step }));
};

// The task's step for `by` (a machine): a worker's step is given out with its
// briefing (with the `facts` the machine gathered), a command step is claimed,
// a wait is only described.
export const giveTaskStep = (board: Board, taskId: string, by: string, nowIso: string, untilIso: string, facts: Record<string, string> = {}): Work<StepGiven> => {
  const task = taskOf(board, taskId);
  if (task === undefined) return refused("unknown-task", `there is no task ${taskId}`);
  if (task.step === DONE) return refused("done", `${taskId} is done already`);
  const step = board.workflow.steps[task.step];
  if (step === undefined) return refused("unknown-step", `${taskId} is at ${task.step}, which the workflow doesn't have`);
  const base = { task: taskId, step: task.step };
  if (step.wait !== undefined) return { answer: { ok: { kind: "wait", ...base, waitingFor: waitingFor(board, taskId) } } };
  if (step.run !== undefined) {
    const command = step.run;
    return fromChange(claim(board, taskId, by, untilIso), () => ({ kind: "run", ...base, command, refs: task.refs, untilIso }));
  }
  const given = giveStep(board, taskId, { by, atIso: nowIso, untilIso, facts });
  if ("refused" in given) return { answer: given };
  const can = step.worker ?? "read";
  return {
    board: given.board,
    answer: {
      ok: { kind: "worker", ...base, can, ...(step.model !== undefined && { model: step.model }), ...(step.effort !== undefined && { effort: step.effort }), refs: task.refs, briefing: given.briefing, assignment: given.assignment.fhir, untilIso },
    },
  };
};

// A claim `by` gives back because it can't do the step: the task is anyone's
// again at once. It counts as a failed try unless it's a free wait.
export const handBackTaskStep = (board: Board, taskId: string, by: string, { why, countsAsTry }: StepHandBack, nowIso: string): Work<{ id: string; step: string }> => {
  const task = taskOf(board, taskId);
  if (task === undefined) return refused("unknown-task", `there is no task ${taskId}`);
  if (task.claim?.by !== by) return refused("not-claimer", task.claim === undefined ? `${taskId} isn't claimed` : `${taskId} is claimed by someone else`);
  const unclaimed = unclaim(board, taskId, nowIso);
  if ("refused" in unclaimed) return { answer: unclaimed };
  const handedBack = countsAsTry ? boardOr(countTry(unclaimed.board, taskId, task.step, false, why), unclaimed.board) : unclaimed.board;
  return { board: handedBack, answer: { ok: { id: taskId, step: task.step } } };
};

const reportedAt = (board: Board, taskId: string, questions: string[]): StepReported => ({ step: taskOf(board, taskId)?.step ?? DONE, questions });

// A command step's result: pass moves the task on, fail goes to on_fail (or
// stays) and counts toward a hold. One the board refuses (a machine path in the
// output, say) is a failed try too, and its claim ends.
const reportCommand = (board: Board, taskId: string, by: string, passed: boolean, output: string, nowIso: string): Work<StepReported> => {
  const task = taskOf(board, taskId)!;
  const step = board.workflow.steps[task.step]!;
  if (task.claim?.by !== by) return refused("not-claimer", task.claim === undefined ? `${taskId} isn't claimed; take its step first` : `${taskId} is claimed by someone else`);
  const move = passed ? step.next[0]! : (step.on_fail ?? task.step);
  const proof: Record<string, string> = output.trim() === "" ? {} : { output };
  const applied = applyOutcome(board, taskId, { move, note: passed ? "command passed" : "command failed", proof, by, atIso: nowIso, ...(!passed && { failed: true }) });
  if (!("refused" in applied)) return { board: applied.board, answer: { ok: reportedAt(applied.board, taskId, []) } };
  const counted = boardOr(countTry(board, taskId, task.step, false, applied.refused.reason), board);
  return { board: boardOr(unclaim(counted, taskId, nowIso), counted), answer: applied };
};

export const reportTaskStep = (board: Board, taskId: string, by: string, sent: StepReport, nowIso: string): Work<StepReported> => {
  const task = taskOf(board, taskId);
  if (task === undefined) return refused("unknown-task", `there is no task ${taskId}`);
  if (task.step === DONE) return refused("done", `${taskId} is done already`);
  const step = board.workflow.steps[task.step];
  if (step === undefined) return refused("unknown-step", `${taskId} is at ${task.step}, which the workflow doesn't have`);
  if ("passed" in sent) return step.run === undefined ? refused("not-run", `${task.step} isn't a command step`) : reportCommand(board, taskId, by, sent.passed, sent.output, nowIso);
  if (step.worker === undefined) return refused("not-worker", `${task.step} isn't a worker's step`);
  const reported = applyReport(board, taskId, sent.report, { nowIso, by });
  return "refused" in reported ? { board: reported.board, answer: reported } : { board: reported.board, answer: { ok: reportedAt(reported.board, taskId, reported.questions) } };
};

// A person decides only the suggestion they were shown: one that changed (or was
// decided) since is refused, for them to look again.
const shownIsPending = (board: Board, shown: SuggestionShown): boolean => {
  const { pending } = board.suggestions;
  return pending !== undefined && pending.atIso === shown.atIso && pending.change === shown.change;
};
const SUGGESTION_CHANGED = "the suggestion changed; look again";

export const acceptShownSuggestion = (board: Board, shown: SuggestionShown): Work<{ step: string; change: string }> => {
  if (board.suggestions.pending !== undefined && !shownIsPending(board, shown)) return refused("suggestion-changed", SUGGESTION_CHANGED);
  const worked = accept(board);
  return "refused" in worked ? { answer: worked } : { board: worked.board, answer: { ok: { step: worked.step, change: worked.change } } };
};

export const rejectShownSuggestion = (board: Board, shown: SuggestionShown, why: string): Work<null> => {
  if (board.suggestions.pending !== undefined && !shownIsPending(board, shown)) return refused("suggestion-changed", SUGGESTION_CHANGED);
  return fromChange(reject(board, why), () => null);
};
