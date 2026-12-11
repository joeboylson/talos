// What the examples share: a clock that moves a minute at a time (so runs are the
// same every time), a fake worker that answers from canned FHIR reports, and the
// loop that does whatever the board says is ready. Every call into the board goes
// through the module's index, as a program using the module would make it.
import { applyOutcome, applyReport, giveStep, nextFor, signal, skipStep, taskOf } from "../../index";
import type { Board, Change, FhirTask, Given, Next, Reported, SignalFrom, Step, Task, Visit } from "../../index";

export type Say = (line: string) => void;
export type Clock = () => string;

export const createClock = (startIso = "2026-12-01T09:00:00.000Z"): Clock => {
  let minutes = 0;
  return () => new Date(Date.parse(startIso) + 60_000 * minutes++).toISOString();
};

export const minutesAfter = (iso: string, minutes: number): string => new Date(Date.parse(iso) + 60_000 * minutes).toISOString();

// The board a change made. A refusal here is a bug in the example.
export const mustWork = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused (${change.refused.code}): ${change.refused.reason}`);
  return change.board;
};

const mustGive = (given: Given) => {
  if ("refused" in given) throw new Error(`refused (${given.refused.code}): ${given.refused.reason}`);
  return given;
};

// What a worker sends back, as the report's own outputs: [type, text] pairs, or
// that it couldn't do the step.
export type Output = [type: string, text: string];
export type Reply = { outputs: Output[] } | { failed: string };
export const says = (...outputs: Output[]): Reply => ({ outputs });
export const fails = (why: string): Reply => ({ failed: why });

// `replies` are by "<task id>@<step>": one for each time that task is given that
// step, in order. A visit with no reply listed goes fine. The fake worker doesn't
// read its briefing; `briefed`, when given, is told it, for an example to show.
export type Script = { worker: string; replies: Record<string, Reply[]>; briefed?: (taskId: string, step: string, briefing: string) => void };

// A report that is accepted for any step: a summary, a passing check for each thing
// the step's `proof` asks for, and "pass" where the step has a decision to make.
const ordinary = (name: string, step: Step): Reply =>
  says(["summary", `${name} went fine`], ...(step.proof ?? []).map((what): Output => ["check", `pass: ${what}`]), ...(step.next.length > 1 ? [["decision", "pass"] as Output] : []));

// The assignment as it was given out, finished: what the worker sends back.
const reportOf = (assignment: FhirTask, reply: Reply, endIso: string): FhirTask => {
  const executionPeriod = { start: assignment.executionPeriod?.start ?? endIso, end: endIso };
  const outputs = (pairs: Output[]) => pairs.map(([text, valueString]) => ({ type: { text }, valueString }));
  return "failed" in reply
    ? { ...assignment, status: "failed", statusReason: { text: reply.failed }, executionPeriod, output: outputs([["summary", `gave up: ${reply.failed}`]]) }
    : { ...assignment, status: "completed", executionPeriod, output: outputs(reply.outputs) };
};

const arrow = (visit: Visit): string => `${visit.step} -> ${visit.move}${visit.sentBack === true ? " (sent back)" : ""}${visit.note === undefined ? "" : `: ${visit.note}`}`;
const madeLines = (before: Board, after: Board): string[] => after.tasks.filter((task) => taskOf(before, task.id) === undefined).map((task) => `    + new ${task.type} ${task.id}, at ${task.step}: ${task.title}`);
const noteLines = (before: Board, after: Board): string[] => after.notes.slice(before.notes.length).map((note) => `    note on ${note.task} from ${note.by}: ${note.text}`);
const heldLines = (task: Task | undefined): string[] => (task?.heldBecause === undefined ? [] : [`    HELD, waiting for a person: ${task.heldBecause}`]);

const linesFor = (before: Board, after: Board, id: string, reported?: Reported): string[] => {
  const task = taskOf(after, id);
  const visit = task?.history.at(-1);
  const head = reported !== undefined && "refused" in reported ? `${id}: report refused (${reported.refused.code}): ${reported.refused.reason}` : `${id}: ${visit === undefined ? "no move" : arrow(visit)}`;
  const questions = reported !== undefined && "questions" in reported ? reported.questions.map((question) => `    question for a person (not kept): ${question}`) : [];
  return [head, ...madeLines(before, after), ...noteLines(before, after), ...questions, ...heldLines(task)];
};

// Every task, and where it is: what the board says about what it waits for.
export const standing = (board: Board): string[] => {
  const open = new Map(nextFor(board, {}).map((next): [string, Next] => [next.id, next]));
  return board.tasks.map((task) => {
    const next = open.get(task.id);
    if (next === undefined) return `  ${task.id} (${task.type}): done`;
    const state = next.heldBecause !== undefined ? `HELD (${next.heldBecause})` : next.waitingFor.length > 0 ? `waiting: ${next.waitingFor.join("; ")}` : "ready";
    return `  ${task.id} (${task.type}): at ${next.step}, ${state}`;
  });
};

// What a loop may pick up: nothing is making it wait, it isn't held or claimed, and
// it is a step the loop can do itself (a worker's, a wait whose signal has arrived,
// or one the board skips).
const isReady = (next: Next): boolean =>
  next.waitingFor.length === 0 && next.heldBecause === undefined && next.claimedBy === undefined && ["worker", "wait", "skipped"].includes(next.how.kind);

const doOne = (board: Board, next: Next, script: Script, now: Clock, say: Say): Board => {
  const at = now();
  const step = board.workflow.steps[next.step]!;
  if (next.how.kind === "skipped") {
    const after = mustWork(skipStep(board, next.id, at));
    linesFor(board, after, next.id).forEach(say);
    return after;
  }
  if (next.how.kind === "wait") {
    const after = mustWork(applyOutcome(board, next.id, { move: step.next[0]!, note: `${next.how.signal} arrived`, proof: {}, by: "board", atIso: at }));
    linesFor(board, after, next.id).forEach(say);
    return after;
  }
  // How many times this task has been given this step already: the index of its reply.
  const attempt = board.assignments.filter((each) => each.task === next.id && each.step === next.step).length;
  const handed = mustGive(giveStep(board, next.id, { by: script.worker, atIso: at, untilIso: minutesAfter(at, 30) }));
  script.briefed?.(next.id, next.step, handed.briefing);
  const reply = script.replies[`${next.id}@${next.step}`]?.[attempt] ?? ordinary(next.step, step);
  const endedAt = now();
  const reported = applyReport(handed.board, next.id, reportOf(handed.assignment.fhir, reply, endedAt), { nowIso: endedAt, by: script.worker });
  linesFor(board, reported.board, next.id, reported).forEach(say);
  return reported.board;
};

const MOST_MOVES = 200;

// Does everything that is ready, one move at a time, until nothing is: the way a
// worker loop would, asking the board what is next. Tasks held, waiting for a
// signal or for a person's tick are left for the script to deal with.
export const work = (board: Board, script: Script, now: Clock, say: Say, moves = 0): Board => {
  if (moves > MOST_MOVES) throw new Error("the example keeps going: a step never finishes");
  const ready = nextFor(board, {}).find(isReady);
  return ready === undefined ? board : work(doOne(board, ready, script, now, say), script, now, say, moves + 1);
};

// The caller records that a signal arrived (a timer rang, a customer wrote back),
// through the board's `signal`, for the tasks waiting at a step that waits for it.
// `from` is who sent it and when.
export const ring = (board: Board, taskIds: string[], name: string, from: SignalFrom, say: Say): Board => {
  const notWaiting = taskIds.filter((id) => {
    const task = taskOf(board, id);
    return task === undefined || board.workflow.steps[task.step]?.wait !== name;
  });
  if (notWaiting.length > 0) throw new Error(`${notWaiting.join(", ")} isn't waiting for "${name}"`);
  return taskIds.reduce((now, id) => {
    say(`signal "${name}" arrives for ${id}`);
    return mustWork(signal(now, id, name, from));
  }, board);
};

// A person ticks what they own: an outcome by their role, with the ticks and the
// proof they give. It asks for the step's forward move; the board keeps the task
// there until everything is ticked.
export const tick = (board: Board, taskId: string, by: string, ticks: Record<string, string>, atIso: string, say: Say): Board => {
  const step = board.workflow.steps[taskOf(board, taskId)!.step]!;
  const after = mustWork(applyOutcome(board, taskId, { move: step.next[0]!, note: `${by} ticked ${Object.keys(ticks).join(", ")}`, proof: {}, ticks, by, atIso }));
  linesFor(board, after, taskId).forEach(say);
  return after;
};
