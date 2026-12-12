import { DECISION_PATTERN, FINDING_PATTERN, reportProblems } from "./fhir";
import type { FhirTask } from "./fhir";
import { ASSIGNMENT_LIMITS as LIMITS } from "./limits";
import type { Outcome } from "./moves";
import { findMachinePath } from "./paths";
import type { Board, Found, Note, Refusal } from "./shapes";
import { taskOf } from "./tasks";

// What the board takes from a worker's report: the outcome to apply, the
// questions for a person (not on the board; the program may keep them), the notes to keep on tasks, and the
// report as it should be kept (ids, times, requester and owner filled in).
export type Read = { outcome: Outcome; questions: string[]; notes: Note[]; report: FhirTask } | { refused: Refusal };

const QUESTION = /^question:\s*/i;
const SPINOFF = /^spinoff:\s*/i;
const FOLLOWUP = /^followup:\s*/i;
const WORKER = "worker";

type Output = { type: { text: string }; valueString: string };

const refuse = (code: string, reason: string): { refused: Refusal } => ({ refused: { code, reason } });
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isOutput = (value: unknown): value is Output => isRecord(value) && isRecord(value.type) && typeof value.type.text === "string" && typeof value.valueString === "string";
const isNoteMarked = (mark: RegExp) => (value: unknown): value is Output => isOutput(value) && value.type.text === "note" && mark.test(value.valueString);
const isQuestion = isNoteMarked(QUESTION);
const isSpinoff = isNoteMarked(SPINOFF);
const isFollowup = isNoteMarked(FOLLOWUP);
const isPlainNote = (value: unknown): value is Output => isOutput(value) && value.type.text === "note" && ![QUESTION, SPINOFF, FOLLOWUP].some((mark) => mark.test(value.valueString));

const outputsIn = (sent: unknown): unknown[] => (isRecord(sent) && Array.isArray(sent.output) ? sent.output : []);
const valuesOf = (outputs: Output[], type: string): string[] => outputs.filter((output) => output.type.text === type).map((output) => output.valueString);

// Questions come out of the report before its shape is checked; they are held
// to their own count and length, and the path check, since the program keeps them.
const questionsIn = (sent: unknown): string[] => outputsIn(sent).filter(isQuestion).map((output) => output.valueString.replace(QUESTION, "").trim());
const withoutQuestions = (sent: unknown): unknown => (isRecord(sent) && Array.isArray(sent.output) ? { ...sent, output: sent.output.filter((output) => !isQuestion(output)) } : sent);

// Anything a worker wrote that is kept, to be checked for paths from one machine.
const postedTexts = (sent: unknown): string[] => [
  ...outputsIn(sent).filter(isOutput).map((output) => output.valueString),
  ...(isRecord(sent) && isRecord(sent.statusReason) && typeof sent.statusReason.text === "string" ? [sent.statusReason.text] : []),
];

// "<title> | <details>"; a note with only a title has that as its details too.
const foundFrom = (text: string, mark: RegExp): Found | undefined => {
  const [title = "", ...details] = text.replace(mark, "").split("|");
  return title.trim() === "" ? undefined : { title: title.trim(), details: details.join("|").trim() || title.trim() };
};
const foundsIn = (sent: unknown, isMarked: (value: unknown) => value is Output, mark: RegExp): (Found | undefined)[] =>
  outputsIn(sent).filter(isMarked).map((output) => foundFrom(output.valueString, mark));

const chunks = (text: string): string[] => (text.length <= LIMITS.maxTextLength ? [text] : [text.slice(0, LIMITS.maxTextLength), ...chunks(text.slice(LIMITS.maxTextLength))]);

// The board fills in which assignment this is, who asked, who has it, and when it
// started and ended: it knows these better than the worker does. A
// long plain note is split into several; spinoffs and follow-ups aren't, since
// splitting would cut them in two (one that is too long is refused instead).
const tidied = (sent: unknown, kept: FhirTask, atIso: string): unknown => {
  if (!isRecord(sent)) return sent;
  const { resourceType, id, intent, focus, businessStatus, requester, owner, authoredOn } = kept;
  const output = Array.isArray(sent.output) ? sent.output.flatMap((each) => (isPlainNote(each) ? chunks(each.valueString).map((valueString) => ({ ...each, valueString })) : [each])) : sent.output;
  return { ...sent, resourceType, id, intent, focus, businessStatus, requester, owner, authoredOn, executionPeriod: { start: kept.executionPeriod?.start, end: atIso }, ...(output !== undefined && { output }) };
};

const decisionMove = (decision: string | undefined, next: string[]): string | undefined => {
  if (decision === undefined || decision === "pass") return next[0];
  return DECISION_PATTERN.exec(decision)?.[1];
};

// Only a ticking step's checks tick requirements; elsewhere "pass: R1 ..." is just
// a check. The proof is what follows the id (or the whole check when nothing does).
const ticksFrom = (checks: string[], task: { requirements: { id: string }[] }): Record<string, string> =>
  Object.fromEntries(
    task.requirements.flatMap(({ id }) =>
      checks.flatMap((check) => {
        const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const match = new RegExp(`^pass: ${escaped}(?![\\w.-])\\s*(.*)$`).exec(check);
        return match ? [[id, match[1] || check] as [string, string]] : [];
      }),
    ),
  );

// The task a finding is for ("<task id>: <what>"; the report was checked for this shape).
const findingTarget = (text: string): string => FINDING_PATTERN.exec(text)![1]!;
const findingNote = (text: string, taskId: string, by: string, atIso: string): Note => ({
  task: findingTarget(text),
  by,
  atIso,
  text: `found by ${taskId}: ${text.slice(findingTarget(text).length + 2)}`.slice(0, LIMITS.maxTextLength),
});

// A plain note stays on the task for whoever is next; a finding goes to the task it names.
const notesOf = (outputs: Output[], taskId: string, by: string, atIso: string): Note[] => [
  ...valuesOf(outputs.filter(isPlainNote), "note").map((text): Note => ({ task: taskId, by, atIso, text })),
  ...valuesOf(outputs, "finding").map((text) => findingNote(text, taskId, by, atIso)),
];

const proofOf = (outputs: Output[], assignment: string): Record<string, string> => {
  const said = outputs.filter((output) => output.type.text !== "note").map((output, index): [string, string] => [`${output.type.text} ${index + 1}`, output.valueString]);
  return Object.fromEntries([["assignment", assignment] as [string, string], ...said]);
};

// A worker's visit keeps only which assignment it was: the report is kept once,
// in the assignment, and its proof is read back from there.
export const reportProof = (report: FhirTask): Record<string, string> => proofOf(outputsIn(report).filter(isOutput), report.id);

// A worker's report for the step its task is at, read into an outcome for
// applyOutcome, or refused with why. `kept` is the assignment as it was given out.
// The decision says where the task goes ("pass" is the step's first next); a failed
// report goes to on_fail, or stays. Spinoffs, follow-ups and ticks are as the
// report's notes and checks say; whether the move is allowed is applyOutcome's call.
export const readReport = (board: Board, taskId: string, sent: unknown, kept: FhirTask, atIso: string): Read => {
  const task = taskOf(board, taskId);
  if (task === undefined) return refuse("unknown-task", `there is no task ${taskId}`);
  const step = board.workflow.steps[task.step];
  if (step === undefined) return refuse("unknown-step", `${taskId} is at ${task.step}, which the workflow doesn't have`);
  if (step.worker === undefined) return refuse("no-worker", `${task.step} isn't done by a worker, so it takes no report`);

  const questions = questionsIn(sent);
  if (questions.length > LIMITS.maxQuestions || questions.some((question) => question.length > LIMITS.maxTextLength)) return refuse("bad-report", `a report asks at most ${LIMITS.maxQuestions} questions, each up to ${LIMITS.maxTextLength} characters`);
  const bare = withoutQuestions(sent);
  const path = postedTexts(sent).map(findMachinePath).find((found) => found !== undefined);
  if (path !== undefined) return refuse("machine-path", `${path} is a path on one machine; say where it is in the project instead`);

  const spinoffsRead = foundsIn(bare, isSpinoff, SPINOFF);
  const followupsRead = foundsIn(bare, isFollowup, FOLLOWUP);
  if ([...spinoffsRead, ...followupsRead].some((found) => found === undefined)) return refuse("bad-report", 'spinoff and followup notes read "spinoff: <title> | <details>" and "followup: <title> | <details>"');

  const report = tidied(bare, kept, atIso);
  const problems = reportProblems(report, kept, { needsChecks: (step.proof?.length ?? 0) > 0, needsDecision: step.next.length > 1 });
  if (problems.length > 0) return refuse("bad-report", problems.join("; "));

  // The checks passed, so the report has the FHIR Task's shape and every output has a type and a text.
  const fhir = report as FhirTask;
  const outputs = outputsIn(fhir).filter(isOutput);
  const decisions = valuesOf(outputs, "decision");
  if (decisions.length > 1 || (decisions[0] !== undefined && !DECISION_PATTERN.test(decisions[0]))) return refuse("bad-report", 'a decision is one output: "pass" or "next:<step>"');

  const unknown = valuesOf(outputs, "finding").map(findingTarget).find((id) => taskOf(board, id) === undefined);
  if (unknown !== undefined) return refuse("unknown-task", `a finding is for ${unknown}, which isn't a task on the board`);

  const proof = proofOf(outputs, kept.id);
  const notes = notesOf(outputs, taskId, kept.owner.display, atIso);
  const base = { proof, assignment: kept.id, by: WORKER, atIso };
  if (fhir.status === "failed") return { outcome: { ...base, move: step.on_fail ?? task.step, note: `failed: ${fhir.statusReason?.text ?? ""}`, failed: true }, questions, notes, report: fhir };

  const spinoffs = spinoffsRead as Found[];
  const followups = followupsRead as Found[];
  const ticks = step.ticks === true ? ticksFrom(valuesOf(outputs, "check"), task) : {};
  const outcome: Outcome = {
    ...base,
    move: decisionMove(decisions[0], step.next)!,
    note: valuesOf(outputs, "summary")[0],
    ...(spinoffs.length > 0 && { spinoffs }),
    ...(followups.length > 0 && { followups }),
    ...(Object.keys(ticks).length > 0 && { ticks }),
  };
  return { outcome, questions, notes, report: fhir };
};
