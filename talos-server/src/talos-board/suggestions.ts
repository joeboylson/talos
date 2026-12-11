import { ASSIGNMENT_LIMITS as LIMITS } from "./limits";
import { findMachinePath } from "./paths";
import { DONE } from "./shapes";
import type { Board, Change, Refusal, Suggestion, Visit, Workflow } from "./shapes";

// A step corrected the same way again and again needs better instructions, not
// more retries; this many corrections is when it is worth a suggestion.
export const MIN_CORRECTIONS = 3;
const MAX_EVIDENCE = 8;
const RECENT_REASONS = 6;

const refuse = (code: string, reason: string): { refused: Refusal } => ({ refused: { code, reason } });

// Which step was corrected, how, and what was said about it.
export type Correction = { step: string; kind: string; why: string };

const fromReports = (board: Board): Correction[] =>
  board.assignments.flatMap((assignment) => (assignment.rejectedBecause === undefined ? [] : [{ step: assignment.step, kind: "report refused", why: assignment.rejectedBecause }]));

// Skipped steps, closing and waits for spinoffs are the board passing a task along,
// not corrections. A failed run is the step that failed; a send-back is the step
// the task was sent back to, since that's the one that didn't do its job.
const fromVisit = (board: Board, visit: Visit): Correction[] => {
  const note = visit.note ?? "";
  const isPassedAlong = visit.move === DONE || note.startsWith("skipped") || visit.spinoffs !== undefined;
  if (board.workflow.steps[visit.step] === undefined || isPassedAlong) return [];
  if (note.includes("failed")) return [{ step: visit.step, kind: "failed", why: note }];
  return visit.sentBack === true ? [{ step: visit.move, kind: `sent back from ${visit.step}`, why: note }] : [];
};

const fromHolds = (board: Board): Correction[] =>
  board.tasks.flatMap((task) => (task.heldBecause === undefined ? [] : [{ step: task.step, kind: "held", why: task.heldBecause }]));

// Refused reports, send-backs, failed runs and holds, from the board's own records.
export const corrections = (board: Board): Correction[] => [
  ...fromReports(board),
  ...board.tasks.flatMap((task) => task.history.flatMap((visit) => fromVisit(board, visit))),
  ...fromHolds(board),
];

export type Candidate = {
  step: string;
  corrections: number;
  byKind: Record<string, number>;
  // The latest distinct ones, as "<kind>: <why>".
  recentReasons: string[];
  instructionsNow?: string;
  // Changes to this step that were rejected, so a new one isn't the same again.
  rejectedBefore: { change: string; rejectedBecause: string }[];
};

// The single most corrected step (the one met first when they tie), when it has at
// least MIN_CORRECTIONS; otherwise undefined.
export const topCandidate = (board: Board): Candidate | undefined => {
  const all = corrections(board);
  const count = (step: string): number => all.filter((each) => each.step === step).length;
  const top = [...new Set(all.map((each) => each.step))].reduce<string | undefined>((best, step) => (best === undefined || count(step) > count(best) ? step : best), undefined);
  if (top === undefined || count(top) < MIN_CORRECTIONS) return undefined;
  const mine = all.filter((each) => each.step === top);
  const instructions = board.workflow.steps[top]?.instructions;
  return {
    step: top,
    corrections: mine.length,
    byKind: Object.fromEntries([...new Set(mine.map((each) => each.kind))].map((kind) => [kind, mine.filter((each) => each.kind === kind).length])),
    recentReasons: [...new Set(mine.map((each) => `${each.kind}: ${each.why.slice(0, 200)}`))].slice(-RECENT_REASONS),
    ...(instructions !== undefined && { instructionsNow: instructions }),
    rejectedBefore: board.suggestions.rejected.filter((each) => each.step === top).map((each) => ({ change: each.change, rejectedBecause: each.rejectedBecause })),
  };
};

// Near-identical wording counts as the same change (80% of the same words), so a
// rejected change can't come back reworded.
const wordsOf = (text: string): Set<string> => new Set(text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((word) => word.length > 2));
const sameChange = (a: string, b: string): boolean => {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  const shared = [...x].filter((word) => y.has(word)).length;
  return shared / Math.max(1, new Set([...x, ...y]).size) >= 0.8;
};

// What a loop sends: any of it may be missing or the wrong kind, so it is checked.
export type Proposed = { [Key in keyof Suggestion]?: unknown };

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= LIMITS.maxTextLength;
const isTime = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value));
const TEXTS = ["step", "problem", "change", "why", "by"] as const;

const unsound = (proposed: Proposed): string[] => [
  ...TEXTS.filter((key) => !isText(proposed[key])),
  ...(Array.isArray(proposed.evidence) && proposed.evidence.every(isText) ? [] : ["evidence (a list of short texts)"]),
  ...(isTime(proposed.atIso) ? [] : ["atIso"]),
];

// One change to one step's instructions, put to a person to accept or reject; only
// one waits at a time. Refused when one is waiting already, when the step has no
// instructions to change, when it says a machine path, or when a rejected change
// to that step uses 80% of the same words.
export const suggest = (board: Board, proposed: Proposed): Change => {
  const { pending, rejected } = board.suggestions;
  if (pending !== undefined) return refuse("pending", `one suggestion at a time: the one for ${pending.step} (from ${pending.by}) is still waiting for a person`);
  const missing = unsound(proposed);
  if (missing.length > 0) return refuse("invalid", `a suggestion needs step, problem, evidence, change, why, by and atIso, each up to ${LIMITS.maxTextLength} characters; fix: ${missing.join(", ")}`);
  const given = proposed as Suggestion;
  if (!board.workflow.steps[given.step]?.instructions) return refuse("no-instructions", `${given.step} isn't a step with instructions to change`);
  const path = [given.problem, given.change, given.why, given.by, ...given.evidence].map(findMachinePath).find((found) => found !== undefined);
  if (path !== undefined) return refuse("machine-path", `${path} is a path on one machine; say where it is in the project instead`);
  const before = rejected.find((each) => each.step === given.step && sameChange(each.change, given.change));
  if (before !== undefined) return refuse("rejected-before", `this change to ${given.step} was rejected before: ${before.rejectedBecause}`);
  const { step, problem, why, by, atIso } = given;
  const suggestion: Suggestion = { step, problem, evidence: given.evidence.slice(0, MAX_EVIDENCE), change: given.change.trim(), why, by, atIso };
  return { board: { ...board, suggestions: { ...board.suggestions, pending: suggestion } } };
};

// The change a person accepted. The board's workflow has it already, as a new last
// line of the step's instructions; the caller writes the same line into the workflow
// it keeps, so the next time it reads the workflow the change is still there.
export type Accepted = { board: Board; step: string; change: string } | { refused: Refusal };

const withChange = (workflow: Workflow, step: string, instructions: string, change: string): Workflow => ({
  ...workflow,
  steps: { ...workflow.steps, [step]: { ...workflow.steps[step]!, instructions: `${instructions.trimEnd()}\n${change}` } },
});

// Refused when the step has no instructions now (the workflow changed since it was
// suggested): there is nothing to add the line to, and a person can reject it.
export const accept = (board: Board): Accepted => {
  const { pending, accepted } = board.suggestions;
  if (pending === undefined) return refuse("no-suggestion", "no suggestion is waiting");
  const instructions = board.workflow.steps[pending.step]?.instructions;
  if (!instructions) return refuse("no-instructions", `${pending.step} has no instructions to add the change to any more; reject it`);
  const { pending: _decided, ...rest } = board.suggestions;
  return {
    board: { ...board, workflow: withChange(board.workflow, pending.step, instructions, pending.change), suggestions: { ...rest, accepted: [...accepted, pending] } },
    step: pending.step,
    change: pending.change,
  };
};

// Kept with why, so a change like it is never proposed again.
export const reject = (board: Board, why: string): Change => {
  const { pending, rejected } = board.suggestions;
  if (pending === undefined) return refuse("no-suggestion", "no suggestion is waiting");
  const rejectedBecause = typeof why === "string" && why.trim() !== "" ? why.trim() : "no reason given";
  if (rejectedBecause.length > LIMITS.maxTextLength) return refuse("invalid", `a reason is up to ${LIMITS.maxTextLength} characters`);
  const path = findMachinePath(rejectedBecause);
  if (path !== undefined) return refuse("machine-path", `${path} is a path on one machine; say where it is in the project instead`);
  const { pending: _decided, ...rest } = board.suggestions;
  return { board: { ...board, suggestions: { ...rest, rejected: [...rejected, { ...pending, rejectedBecause }] } } };
};
