import { REPORT_FORMAT } from "./fhir";
import { ASSIGNMENT_LIMITS as LIMITS } from "./limits";
import { FOLLOWUP, SPINOFF, isFinalPass } from "./moves";
import { reportProof } from "./reports";
import { DONE } from "./shapes";
import type { Board, Input, Refusal, Requirement, Step, Task, Visit } from "./shapes";
import { childrenOf, taskOf } from "./tasks";

// Generous on purpose: a briefing is only trimmed past about 25k tokens. Then
// older history keeps one line each and the newest few stay whole.
export const BRIEFING_BUDGET_CHARS = 100_000;
export const KEEP_WHOLE = 6;
const ONE_LINE = 160;
const LAST_NOTES = 20;

export type Briefing = { briefing: string } | { refused: Refusal };

const refuse = (code: string, reason: string): { refused: Refusal } => ({ refused: { code, reason } });
const wants = (step: Step, input: Input): boolean => step.inputs === undefined || step.inputs.includes(input);
const isTicked = (requirement: Requirement): boolean => requirement.tickedBy !== undefined;
const indent = (text: string): string => text.split("\n").map((line) => `  ${line}`).join("\n");
const section = (title: string, lines: string[]): string => (lines.length === 0 ? "" : `${title}\n${lines.join("\n")}`);
const oneLine = (text: string | undefined): string => (text ?? "").replace(/\s+/g, " ").trim().slice(0, ONE_LINE);

const requirementLine = (requirement: Requirement): string => {
  const state = isTicked(requirement)
    ? `TICKED by ${requirement.tickedBy}${requirement.tickedAt === undefined ? "" : ` at ${requirement.tickedAt}`}${requirement.proof === undefined ? "" : ` (proof: ${oneLine(requirement.proof)})`}`
    : `not ticked${requirement.owner === "worker" ? "" : ` (${requirement.owner} ticks it, not you)`}`;
  return `- ${requirement.id} [owner: ${requirement.owner}] ${state}: ${requirement.text}`;
};

// What a sub-task came to: where it is, why it is held, or how it ended.
const lastSaid = (task: Task): string => oneLine([...task.history].reverse().find((visit) => visit.note !== undefined && !visit.note.startsWith("skipped"))?.note) || "-";
const subTaskLine = (child: Task): string => {
  const where = child.heldBecause !== undefined ? `held (${child.heldBecause})` : child.step;
  const ended = child.step === DONE ? ` — ended at ${child.history.at(-1)?.step ?? "?"}; last said: ${lastSaid(child)}` : "";
  return `- ${child.id} (${child.type}) "${child.title}": ${where}${ended}`;
};

const foundTitles = (label: string, found: Visit["spinoffs"]): string[] => (found === undefined ? [] : [`${label}: ${found.map((each) => each.title).join("; ")}`]);
const visitHead = (visit: Visit): string => `- ${visit.step} -> ${visit.move}${visit.sentBack === true ? " (sent back)" : ""}`;

// A worker's visit names its assignment; what its report said is read from there.
const proofOf = (board: Board, visit: Visit): Record<string, string> => {
  const kept = visit.proof.assignment === undefined ? undefined : board.assignments.find((each) => each.fhir.id === visit.proof.assignment && each.isAccepted);
  return kept === undefined ? visit.proof : reportProof(kept.fhir);
};

const visitWhole = (board: Board, visit: Visit): string =>
  [
    `${visitHead(visit)} at ${visit.atIso}${visit.note === undefined ? "" : `: ${visit.note}`}`,
    ...Object.entries(proofOf(board, visit)).map(([what, said]) => indent(`${what}: ${said}`)),
    ...[...foundTitles("spinoffs made", visit.spinoffs), ...foundTitles("follow-ups noted", visit.followups)].map(indent),
  ].join("\n");

const visitShort = (visit: Visit): string => `${visitHead(visit)}${visit.note === undefined ? "" : `: ${oneLine(visit.note)}`}`;

// Oldest first. Trimmed, the older visits are a line each and the newest stay whole.
const historyLines = (board: Board, history: Visit[], isTrimmed: boolean): string[] => {
  const older = isTrimmed ? history.slice(0, Math.max(0, history.length - KEEP_WHOLE)) : [];
  return [...older.map(visitShort), ...history.slice(older.length).map((visit) => visitWhole(board, visit))];
};

// "done" is only offered to a task that may close early: nothing under it, nothing to tick.
const decisionLine = (task: Task, step: Step, board: Board): string => {
  const canClose = childrenOf(board, task.id).length === 0 && task.requirements.length === 0;
  const others = step.next.slice(1).filter((target) => target !== DONE || canClose);
  return others.length === 0
    ? `- finished, it moves to ${step.next[0]}${step.next.length > 1 ? '; decision "pass"' : "; no decision needed"}`
    : `- REQUIRED: exactly one decision output. "pass" moves the task to ${step.next[0]}; "next:<step>" moves it to one of: ${others.join(", ")}. With spinoffs, still give one (the board keeps the task here either way)`;
};

const spinoffLines = (task: Task, step: Step): string[] => [
  step.spinoff_to !== undefined && !isFinalPass(task, step) ? `- note "spinoff: <short title> | <what to fix>": each becomes a new task at ${step.spinoff_to}` : "",
  step.spinoff_to !== undefined && isFinalPass(task, step)
    ? `- THIS IS THE FINAL PASS at ${task.step}: make no spinoffs. Only confirm the earlier spinoffs fixed what they were for; anything new goes in a note "followup: <title> | <what>", which becomes a separate task that doesn't hold this one`
    : "",
  task.type === SPINOFF ? `- you are a spinoff: a new problem outside your one fix goes in a note "followup: <title> | <what>" (a ${FOLLOWUP} task of its own), not a spinoff` : "",
];

const conventions = (board: Board, task: Task, step: Step, hasFacts: boolean): string =>
  [
    "How the board reads your report:",
    ...(hasFacts ? ['- lines marked "(a fact)" above were made by the board, not by anyone\'s report: facts ARE proof. Cite them in your checks; don\'t report something as unproven because you have no shell'] : []),
    decisionLine(task, step, board),
    `- every valueString is at most ${LIMITS.maxTextLength} characters: say less, or use more outputs (the summary is one short sentence); a longer note is split, any other longer output is refused`,
    "- say where things are in the project (src/a.ts:4), never a path from your machine (/Users/…, ~/…, C:\\…): a report with one is refused",
    '- status "failed" (with statusReason) if you couldn\'t do the step',
    ...spinoffLines(task, step),
    step.ticks === true && task.requirements.length > 0 ? '- check "pass: <requirement id> <proof>" ticks a requirement you own' : "",
    step.proof !== undefined && step.proof.length > 0 ? `- your checks cover: ${step.proof.join(", ")}` : "",
    '- note "question: <question>" for a person: make your best choice and carry on; it goes to whoever runs the board (write "question: blocks shipping: <question>" only if the task mustn\'t finish before it\'s answered)',
    '- finding "<task id>: <what>" for something another task has to know; it reaches that task as a note',
    "End your reply with the report as one fenced json block and nothing after it.",
  ]
    .filter((line) => line !== "")
    .join("\n");

type Cut = { isTrimmed: boolean; noteLimit: number };
// Whole first; then older history short; then, if it is still too much, only the newest notes too.
const CUTS: Cut[] = [
  { isTrimmed: false, noteLimit: Infinity },
  { isTrimmed: true, noteLimit: Infinity },
  { isTrimmed: true, noteLimit: LAST_NOTES },
];

const factLines = (facts: Record<string, string>): string[] => Object.entries(facts).map(([name, value]) => `- ${name} (a fact):\n${indent(value)}`);

const compose = (board: Board, task: Task, step: Step, facts: Record<string, string>, cut: Cut): string => {
  const children = childrenOf(board, task.id);
  const notes = board.notes.filter((note) => note.task === task.id).slice(-cut.noteLimit);
  return [
    `You are working ${task.type} ${task.id} "${task.title}", at the ${task.step} step.${task.parent === undefined ? "" : ` It is part of ${task.parent}.`}`,
    wants(step, "refs") ? section("Its references:", Object.entries(task.refs).map(([name, value]) => `- ${name}: ${value}`)) : "",
    wants(step, "requirements") ? section("Its requirements:", task.requirements.map(requirementLine)) : "",
    wants(step, "tasks") ? section("Its sub-tasks, as the board has them now:", children.map(subTaskLine)) : "",
    wants(step, "history") ? section("What has been done on it so far (oldest first):", historyLines(board, task.history, cut.isTrimmed)) : "",
    wants(step, "notes") ? section("Notes left on it:", notes.map((note) => `- ${note.by} at ${note.atIso}: ${note.text}`)) : "",
    section("Facts the board gathered just now:", factLines(facts)),
    `Your step, ${task.step}:\n${step.instructions?.trim() ?? "(no instructions for this step)"}`,
    REPORT_FORMAT,
    conventions(board, task, step, Object.keys(facts).length > 0),
  ]
    .filter((part) => part !== "")
    .join("\n\n");
};

// What a worker is told for the step its task is at: the task, what the step's
// `inputs` ask for (all of them when it names none), the facts the caller gathered
// (marked as facts: they are proof), the step's instructions, and how its report is
// read. Only past the budget is it trimmed: older history to a line each, then (if
// that isn't enough) only the newest notes.
export const briefingFor = (board: Board, taskId: string, facts: Record<string, string>): Briefing => {
  const task = taskOf(board, taskId);
  if (task === undefined) return refuse("unknown-task", `there is no task ${taskId}`);
  const step = board.workflow.steps[task.step];
  if (step === undefined) return refuse("unknown-step", `${taskId} is at ${task.step}, which the workflow doesn't have`);
  if (step.worker === undefined) return refuse("no-worker", `${task.step} isn't done by a worker, so it has no briefing`);
  const firstThatFits = (cuts: Cut[]): string => {
    const text = compose(board, task, step, facts, cuts[0]!);
    return text.length <= BRIEFING_BUDGET_CHARS || cuts.length === 1 ? text : firstThatFits(cuts.slice(1));
  };
  return { briefing: firstThatFits(CUTS) };
};
