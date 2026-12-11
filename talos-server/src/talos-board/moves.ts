import { cancelAssignment } from "./claims";
import { countTry, isHeld } from "./holds";
import { ASSIGNMENT_LIMITS as LIMITS } from "./limits";
import { findMachinePath } from "./paths";
import { DONE } from "./shapes";
import type { Board, Change, Found, Refusal, Requirement, Step, Task, Visit } from "./shapes";
import { addTask, ancestorsOf, appliesTo, childrenOf, taskOf } from "./tasks";
import type { NewTask } from "./tasks";
import { lateRequirements, tickingStep, waitingFor, waitingForBesidesPeople } from "./waits";

// The types the board gives the tasks it makes itself.
export const SPINOFF = "spinoff";
export const FOLLOWUP = "followup";

// What one step came to: where the task goes, what it found, what it ticked.
// `by` is the owner ticking ("worker", or a person's role); `unfinished` comes
// from the caller, who runs the workflow's `unfinished` command.
export type Outcome = {
  move: string;
  note?: string;
  proof: Record<string, string>;
  spinoffs?: Found[];
  followups?: Found[];
  ticks?: Record<string, string>;
  by: string;
  atIso: string;
  unfinished?: boolean;
  // The step couldn't be done (a report with status "failed"): a failed try even
  // at a step with no on_fail, where the task stays put.
  failed?: boolean;
  // The assignment a worker's report is kept in: the visit keeps only its id.
  assignment?: string;
};

const refuse = (code: string, reason: string): { refused: Refusal } => ({ refused: { code, reason } });
const then = (change: Change, next: (board: Board) => Change): Change => ("refused" in change ? change : next(change.board));
const withTask = (board: Board, changed: Task): Board => ({ ...board, tasks: board.tasks.map((task) => (task.id === changed.id ? changed : task)) });
const isDone = (task: Task): boolean => task.step === DONE;
const isTicked = (requirement: Requirement): boolean => requirement.tickedBy !== undefined;
const firstProblem = (problems: (Refusal | undefined)[]): Refusal | undefined => problems.find((problem) => problem !== undefined);

// A move that is itself the wait (staying at a wait step) counts the signal as arrived.
const withSignal = (board: Board, task: Task, step: Step, outcome: Outcome): Board => {
  const isTheWait = step.wait !== undefined && outcome.move === task.step;
  return isTheWait ? { ...board, signals: { ...board.signals, [task.id]: [...(board.signals[task.id] ?? []), step.wait!] } } : board;
};

// A person with something to tick at a ticking step is answering, not moving: the
// task waits for people, so what people have yet to tick (this person's own, or
// another's) never turns their answer away. Anyone else's outcome is refused while
// it waits, and so is an answer while something else (a sub-task, a signal) is in the way.
const isAnswering = (task: Task, step: Step, outcome: Outcome): boolean =>
  step.ticks === true && outcome.by !== "worker" && task.requirements.some((requirement) => requirement.owner === outcome.by && !isTicked(requirement));

const cannotWork = (board: Board, task: Task, step: Step, outcome: Outcome): Refusal | undefined => {
  if (isHeld(task)) return { code: "held", reason: `${task.id} is held (${task.heldBecause}); a person has to release it` };
  const judged = withSignal(board, task, step, outcome);
  const waits = isAnswering(task, step, outcome) ? waitingForBesidesPeople(judged, task.id) : waitingFor(judged, task.id);
  return waits.length > 0 ? { code: "waiting", reason: `${task.id} is waiting: ${waits.join("; ")}` } : undefined;
};

const movesFrom = (task: Task, step: Step): string[] => [...new Set([...step.next, task.step, ...(step.on_fail === undefined ? [] : [step.on_fail])])];

const unknownMove = (task: Task, step: Step, outcome: Outcome): Refusal | undefined =>
  movesFrom(task, step).includes(outcome.move) ? undefined : { code: "bad-move", reason: `"${outcome.move}" isn't a move from ${task.step}; moves: ${movesFrom(task, step).join(", ")}` };

const postedTexts = (outcome: Outcome): string[] => [
  outcome.note ?? "",
  ...Object.entries(outcome.proof).flat(),
  ...[...(outcome.spinoffs ?? []), ...(outcome.followups ?? [])].flatMap((found) => [found.title, found.details]),
  ...Object.values(outcome.ticks ?? {}),
];

const machinePath = (outcome: Outcome): Refusal | undefined => {
  const found = postedTexts(outcome).map(findMachinePath).find((path) => path !== undefined);
  return found === undefined ? undefined : { code: "machine-path", reason: `${found} is a path on one machine; say where it is in the project instead` };
};

// Only a requirement's owner ticks it: a worker can't tick what product owns.
const wrongTick = (task: Task, outcome: Outcome): Refusal | undefined => {
  const ids = Object.keys(outcome.ticks ?? {});
  const unknown = ids.filter((id) => !task.requirements.some((requirement) => requirement.id === id));
  if (unknown.length > 0) return { code: "unknown-requirement", reason: `${task.id} has no requirement ${unknown.join(", ")}` };
  const notTheirs = task.requirements.filter((requirement) => ids.includes(requirement.id) && requirement.owner !== outcome.by);
  return notTheirs.length > 0 ? { code: "not-owner", reason: `${outcome.by} can't tick ${notTheirs.map((requirement) => requirement.id).join(", ")}: only its owner can` } : undefined;
};

const spinoffsWithoutPlace = (task: Task, step: Step, outcome: Outcome): Refusal | undefined =>
  (outcome.spinoffs ?? []).length > 0 && step.spinoff_to === undefined && task.type !== SPINOFF ? { code: "no-spinoffs", reason: `${task.step} can't make spinoffs` } : undefined;

// The outcome as it is being worked out: the ticks are on the task already, and
// each rule below may change the move, the spinoffs and follow-ups, or add a note.
type Draft = { board: Board; task: Task; step: Step; outcome: Outcome; move: string; spinTo: string; spinoffs: Found[]; followups: Found[]; notes: string[] };

const withTicks = (task: Task, outcome: Outcome): Task => ({
  ...task,
  requirements: task.requirements.map((requirement) => {
    const proof = outcome.ticks?.[requirement.id];
    return proof === undefined || isTicked(requirement) ? requirement : { ...requirement, tickedBy: outcome.by, tickedAt: outcome.atIso, proof };
  }),
});

const draftOf = (board: Board, task: Task, step: Step, outcome: Outcome): Draft => {
  const ticked = withTicks(task, outcome);
  return { board: withTask(board, ticked), task: ticked, step, outcome, move: outcome.move, spinTo: step.spinoff_to ?? outcome.move, spinoffs: outcome.spinoffs ?? [], followups: outcome.followups ?? [], notes: [] };
};

// How many times this step has already sent out spinoffs for this task. The last
// pass allowed makes none: a spinoff then would have nothing left to check it.
const spinoffPasses = (task: Task): number => task.history.filter((visit) => visit.step === task.step && (visit.spinoffs?.length ?? 0) > 0).length;
export const isFinalPass = (task: Task, step: Step): boolean => step.max_passes !== undefined && spinoffPasses(task) >= step.max_passes - 1;

// Spinoffs keep the task at its step, waiting for them. A spinoff's own finds,
// and any made on the final pass, become follow-ups that hold nobody.
const routeSpinoffs = (d: Draft): Draft => {
  if (d.spinoffs.length === 0) return d;
  return d.task.type === SPINOFF || isFinalPass(d.task, d.step) ? { ...d, spinoffs: [], followups: [...d.followups, ...d.spinoffs] } : { ...d, move: d.task.step };
};

// Sent back to a step that isn't for this task's type (a feature to build): the
// failure becomes a spinoff that can fix it, and the task waits at its step.
const sendBackToMissingStep = (d: Draft): Draft => {
  const target = d.board.workflow.steps[d.move];
  if (target === undefined || appliesTo(target, d.task) || d.move === d.task.step || d.move === d.step.next[0]) return d;
  const failure = Object.entries(d.outcome.proof).map(([key, value]) => `${key}: ${value}`).join("\n");
  const details = `${d.outcome.note ?? ""}\n${failure}`.trim().slice(0, LIMITS.maxTextLength);
  return { ...d, move: d.task.step, spinoffs: [...d.spinoffs, { title: `do what ${d.task.step} sent back`, details }] };
};

const isAtOrBefore = (board: Board, move: string, step: string): boolean => {
  const at = board.workflow.order.indexOf(move);
  return at !== -1 && at <= board.workflow.order.indexOf(step);
};

// A requirement added after the ticking step (scope changed late): back to that step.
const backToTicking = (d: Draft): Draft => {
  const late = lateRequirements(d.board, d.task.id);
  const ticking = tickingStep(d.board);
  if (late.length === 0 || ticking === undefined || isAtOrBefore(d.board, d.move, ticking)) return d;
  return { ...d, move: ticking, notes: [...d.notes, `scope changed: ${late.map((requirement) => requirement.id).join(", ")} added after ${ticking}; back to ${ticking}`] };
};

// A ticking step keeps the forward move until every requirement is ticked,
// whoever owns it; sending the task back (to fix what's missing) always goes.
const holdAtTicking = (d: Draft): Draft =>
  d.step.ticks === true && d.move === d.step.next[0] && d.task.requirements.some((requirement) => !isTicked(requirement)) ? { ...d, move: d.task.step } : d;

// Steps this one needs that the task hasn't finished yet; ones that don't apply to it don't count.
const missingNeeds = (d: Draft): string[] =>
  (d.step.needs ?? []).filter((need) => {
    const needed = d.board.workflow.steps[need];
    return needed !== undefined && appliesTo(needed, d.task) && !d.task.history.some((visit) => visit.step === need && visit.move !== need);
  });

const sendBackForNeeds = (d: Draft): Draft => {
  const missing = missingNeeds(d);
  return d.move === d.step.next[0] && missing.length > 0 ? { ...d, move: missing[0]!, notes: [...d.notes, `board sent it back: ${d.task.step} needs ${missing.join(", ")} first`] } : d;
};

const RULES = [routeSpinoffs, sendBackToMissingStep, backToTicking, holdAtTicking, sendBackForNeeds];
const resolve = (draft: Draft): Draft => RULES.reduce((now, rule) => rule(now), draft);

// Why the task can't be done yet, or undefined. Closing early (done isn't the
// step's own next move) is only for a task with nothing under it and nothing to tick.
const whyNotDone = (d: Draft): string | undefined => {
  const children = childrenOf(d.board, d.task.id);
  const isEarly = d.step.next[0] !== DONE;
  const reasons: [boolean, string][] = [
    [children.some((child) => !isDone(child)), "has sub-tasks that aren't done"],
    [d.task.requirements.some((requirement) => !isTicked(requirement)), "has requirements that aren't ticked"],
    [d.outcome.unfinished === true, "has unfinished work"],
    [isEarly && children.length > 0, "has sub-tasks, so it can't close early"],
    [isEarly && d.task.requirements.length > 0, "has requirements, so it can't close early"],
  ];
  return reasons.find(([applies]) => applies)?.[1];
};

// Marked when it happens (the workflow may change later): a move to a step other
// than the one after this.
const isSentBack = (d: Draft): boolean => d.move !== d.task.step && d.move !== DONE && d.move !== d.step.next[0];

const visitOf = (d: Draft): Visit => {
  const note = [d.outcome.note, ...d.notes].filter((part) => part !== undefined && part !== "").join("; ");
  return {
    step: d.task.step,
    atIso: d.outcome.atIso,
    move: d.move,
    ...(note !== "" && { note }),
    proof: d.outcome.assignment === undefined ? d.outcome.proof : { assignment: d.outcome.assignment },
    ...(isSentBack(d) && { sentBack: true as const }),
    ...(d.spinoffs.length > 0 && { spinoffs: d.spinoffs }),
    ...(d.followups.length > 0 && { followups: d.followups }),
  };
};

const foundText = (found: Found): string => (found.details === found.title ? found.title : `${found.title}: ${found.details}`).slice(0, LIMITS.maxTextLength);

// addTask starts a task at the first step; these start elsewhere or wait.
const addMade = (board: Board, input: NewTask, extra: Partial<Task>): Change =>
  then(addTask(board, input), (added) => ({ board: { ...added, tasks: added.tasks.map((task) => (task.id === input.id ? { ...task, ...extra } : task)) } }));

// A spinoff fixes something in its task's own things, so it keeps the task's
// references (which folder its steps run in, which email it is about).
const addSpinoffs = (board: Board, d: Draft): Change => {
  const first = childrenOf(board, d.task.id).length;
  return d.spinoffs.reduce<Change>(
    (change, found, index) => then(change, (now) => addMade(now, { id: `${d.task.id}-S${first + index + 1}`, title: foundText(found), type: SPINOFF, parent: d.task.id, refs: d.task.refs }, { step: d.spinTo })),
    { board },
  );
};

// A follow-up pointing at the same file:line as an open one is the same find,
// and so is one with the same title. Overlapping lines (a.ts:538-541 and a.ts:539) are one place.
type Seen = { text: string; finding: string | undefined };
const placesIn = (text: string) => [...text.matchAll(/([\w./-]+\.\w+):(\d+)(?:-(\d+))?/g)].map((match) => ({ file: match[1], from: Number(match[2]), to: Number(match[3] ?? match[2]) }));
const sharePlace = (a: Seen, b: Seen): boolean => placesIn(a.text).some((x) => placesIn(b.text).some((y) => x.file === y.file && x.from <= y.to && y.from <= x.to));
const sameTitle = (a: Seen, b: Seen): boolean => a.finding !== undefined && b.finding !== undefined && a.finding.trim().toLowerCase() === b.finding.trim().toLowerCase();
const seenOf = (found: Found): Seen => ({ text: foundText(found), finding: found.title });
const openFollowups = (board: Board): Seen[] => board.tasks.filter((task) => task.type === FOLLOWUP && !isDone(task)).map((task) => ({ text: task.title, finding: task.refs.finding }));

const freshFollowups = (board: Board, found: Found[]): Found[] =>
  found.reduce<Found[]>((kept, one) => {
    const mine = seenOf(one);
    return [...openFollowups(board), ...kept.map(seenOf)].some((other) => sameTitle(mine, other) || sharePlace(mine, other)) ? kept : [...kept, one];
  }, []);

// Follow-ups are found work that holds nobody: top-level tasks of their own that
// wait for the top task of the one that found them.
const addFollowups = (board: Board, d: Draft): Change => {
  const top = ancestorsOf(board, d.task.id).at(-1)?.id ?? d.task.id;
  const have = board.tasks.filter((task) => task.type === FOLLOWUP).length;
  return freshFollowups(board, d.followups).reduce<Change>(
    (change, found, index) => then(change, (now) => addMade(now, { id: `FU${have + index + 1}`, title: foundText(found), type: FOLLOWUP, refs: { "found by": d.task.id, finding: found.title } }, { after: top })),
    { board },
  );
};

// A failed run counts toward a hold, a good one starts the count again. Staying
// put (waiting for spinoffs, for a tick) is neither.
const isFailure = (d: Draft): boolean => d.outcome.failed === true || (d.step.on_fail !== undefined && d.outcome.move === d.step.on_fail && d.move === d.outcome.move);
const countThisTry = (board: Board, d: Draft): Change =>
  d.move === d.task.step && !isFailure(d) ? { board } : countTry(board, d.task.id, d.task.step, !isFailure(d), d.outcome.note);

// A go-ahead is used up: leaving a wait clears its signal, and so does arriving at
// one, so a signal sent before the task got there (or on an earlier pass) doesn't count.
const withoutUsedSignals = (board: Board, task: Task, to: string): Board => {
  if (to === task.step || board.signals[task.id] === undefined) return board;
  const used = [board.workflow.steps[task.step]?.wait, board.workflow.steps[to]?.wait].filter((name) => name !== undefined);
  const kept = (board.signals[task.id] ?? []).filter((name) => !used.includes(name));
  return { ...board, signals: { ...board.signals, [task.id]: kept } };
};

// The outcome is the report a claim was waiting for, so the claim ends with it
// (and with it the lock it held). Its assignment is cancelled, so it can't be
// reported on later; a report that is that assignment's replaces it (applyReport).
const record = (d: Draft): Change => {
  const { claim: ended, ...unclaimed } = d.task;
  const moved = withoutUsedSignals(withTask(d.board, { ...unclaimed, step: d.move, history: [...d.task.history, visitOf(d)] }), d.task, d.move);
  const cancelled = ended?.assignment === undefined ? moved : cancelAssignment(moved, ended.assignment, d.outcome.atIso);
  return then(addSpinoffs(cancelled, d), (withSpinoffs) => then(addFollowups(withSpinoffs, d), (withFollowups) => countThisTry(withFollowups, d)));
};

// What a step came to, written to the board: the move, the ticks, new spinoffs
// and follow-ups, and the try counted. Refused with the board untouched when the
// task is held or waiting, or the outcome breaks a rule.
export const applyOutcome = (board: Board, taskId: string, outcome: Outcome): Change => {
  const task = taskOf(board, taskId);
  if (task === undefined) return refuse("unknown-task", `there is no task ${taskId}`);
  if (isDone(task)) return refuse("done", `${taskId} is done already`);
  const step = board.workflow.steps[task.step];
  if (step === undefined) return refuse("unknown-step", `${taskId} is at ${task.step}, which the workflow doesn't have`);
  const problem = firstProblem([cannotWork(board, task, step, outcome), unknownMove(task, step, outcome), machinePath(outcome), wrongTick(task, outcome), spinoffsWithoutPlace(task, step, outcome)]);
  if (problem !== undefined) return { refused: problem };
  const draft = resolve(draftOf(board, task, step, outcome));
  const notDone = draft.move === DONE ? whyNotDone(draft) : undefined;
  return notDone === undefined ? record(draft) : refuse("cannot-close", `${taskId} can't be done: it ${notDone}`);
};

// A step that isn't for the task moves it on to its first next step, with no try counted.
export const skipStep = (board: Board, taskId: string, atIso: string): Change => {
  const task = taskOf(board, taskId);
  if (task === undefined) return refuse("unknown-task", `there is no task ${taskId}`);
  if (isDone(task)) return refuse("done", `${taskId} is done already`);
  const step = board.workflow.steps[task.step];
  if (step === undefined) return refuse("unknown-step", `${taskId} is at ${task.step}, which the workflow doesn't have`);
  if (appliesTo(step, task)) return refuse("applies", `${task.step} is for ${taskId}, so it can't be skipped`);
  const why = step.ticks === true && task.requirements.length === 0 ? "has nothing to tick" : `is for ${(step.for ?? []).join(", ")}`;
  const visit: Visit = { step: task.step, atIso, move: step.next[0]!, proof: {}, note: `skipped: ${task.step} ${why}` };
  return { board: withoutUsedSignals(withTask(board, { ...task, step: visit.move, history: [...task.history, visit] }), task, visit.move) };
};
