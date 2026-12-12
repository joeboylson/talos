// Reading what a person or a machine sends about boards, at the trust
// boundary: shapes and sizes only. talos-board checks the rest (ids, paths,
// moves) and says why it refuses.
import { BOARD_LIMITS, isRecord, type StepAsked, type StepHandBack, type StepReport, type SuggestionRejected, type SuggestionSent, type SuggestionShown } from "talos-shared";
import { ASSIGNMENT_LIMITS, type NewTask, type Requirement, type Scope } from "./talos-board";

// What was read, or why it can't be (refused with the code "invalid").
export type Read<T> = { value: T } | { unreadable: string };
export const unreadable = (reason: string): { unreadable: string } => ({ unreadable: reason });
export const isRead = <T>(read: Read<T>): read is { value: T } => "value" in read;

// The board's own limits on a single text, which the module checks again.
const MAX_TEXT = ASSIGNMENT_LIMITS.maxTextLength;
const MAX_ID = ASSIGNMENT_LIMITS.maxIdLength;

const isText = (value: unknown, max: number = MAX_TEXT): value is string => typeof value === "string" && value.trim() !== "" && value.length <= max;
const isTextRecord = (value: unknown, maxEntries: number): value is Record<string, string> =>
  isRecord(value) && Object.keys(value).length <= maxEntries && Object.entries(value).every(([key, text]) => isText(key, MAX_ID) && isText(text));
export const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.length <= BOARD_LIMITS.maxScopeItems && value.every((item) => isText(item, MAX_ID));
const isRequirement = (value: unknown): value is Requirement => isRecord(value) && isText(value.id, MAX_ID) && isText(value.text) && isText(value.owner, MAX_ID);

export const readTextField = (body: unknown, field: string, max: number = MAX_TEXT): Read<string> => {
  const value = isRecord(body) ? body[field] : undefined;
  return isText(value, max) ? { value: value.trim() } : unreadable(`${field} is text of up to ${max} characters`);
};

// A task's id comes from the address, the rest from the body.
export const readNewTask = (body: unknown): Read<NewTask> => {
  if (!isRecord(body)) return unreadable("a task is a JSON object");
  const { id, title, type, parent, refs, requirements } = body;
  if (!isText(id, MAX_ID)) return unreadable(`id is text of up to ${MAX_ID} characters`);
  if (!isText(title)) return unreadable(`title is text of up to ${MAX_TEXT} characters`);
  if (type !== undefined && !isText(type, MAX_ID)) return unreadable("type is a short text");
  if (parent !== undefined && !isText(parent, MAX_ID)) return unreadable("parent is a task id");
  if (refs !== undefined && !isTextRecord(refs, BOARD_LIMITS.maxRefs)) return unreadable(`refs are up to ${BOARD_LIMITS.maxRefs} names with text`);
  const hasGoodRequirements = requirements === undefined || (Array.isArray(requirements) && requirements.length <= BOARD_LIMITS.maxRequirements && requirements.every(isRequirement));
  if (!hasGoodRequirements) return unreadable(`requirements are up to ${BOARD_LIMITS.maxRequirements} of { id, text, owner }`);
  return {
    value: {
    id,
    title,
    type: type ?? "task",
    ...(parent !== undefined && { parent }),
    ...(refs !== undefined && { refs }),
    ...(requirements !== undefined && { requirements: requirements.map(({ id: requirementId, text, owner }) => ({ id: requirementId, text, owner })) }),
    },
  };
};

export const readTicks = (body: unknown): Read<Record<string, string>> => {
  const ticks = isRecord(body) ? body.ticks : undefined;
  return isTextRecord(ticks, BOARD_LIMITS.maxRequirements) && Object.keys(ticks).length > 0 ? { value: ticks } : unreadable("ticks are requirement ids with the proof for each");
};

// No body, or no scope: the whole board. A manager's settings carry a scope the same way.
export const readScope = (body: unknown): Read<Scope> => {
  const scope = isRecord(body) ? body.scope : undefined;
  if (scope === undefined) return { value: {} };
  if (!isRecord(scope)) return unreadable("scope is an object");
  const { tasks, children, steps, types } = scope;
  const isGood = [tasks, steps, types].every((list) => list === undefined || isTextList(list)) && (children === undefined || typeof children === "boolean");
  if (!isGood || Object.keys(scope).some((key) => !["tasks", "children", "steps", "types"].includes(key))) return unreadable("scope has tasks, steps and types (lists of names) and children (true or false)");
  return { value: scope as Scope };
};

export const readStepReport = (body: unknown): Read<StepReport> => {
  if (!isRecord(body)) return unreadable("a report is a JSON object");
  if ("report" in body) return isRecord(body.report) ? { value: { report: body.report } } : unreadable("report is a FHIR Task");
  const { passed, output } = body;
  if (typeof passed !== "boolean") return unreadable("a command step's report has passed (true or false) and output");
  if (output !== undefined && !(typeof output === "string" && output.length <= BOARD_LIMITS.maxStepOutputChars)) return unreadable(`output is up to ${BOARD_LIMITS.maxStepOutputChars} characters`);
  return { value: { passed, output: output ?? "" } };
};

// Facts are the end of each command's output, so only their count and size are checked.
export const readStepAsked = (body: unknown): Read<StepAsked> => {
  const facts = isRecord(body) ? body.facts : undefined;
  if (facts === undefined) return { value: {} };
  const isFact = ([name, output]: [string, unknown]) => isText(name, MAX_ID) && typeof output === "string" && output.length <= BOARD_LIMITS.maxFactChars;
  const isGood = isRecord(facts) && Object.keys(facts).length <= BOARD_LIMITS.maxFacts && Object.entries(facts).every(isFact);
  return isGood ? { value: { facts: facts as Record<string, string> } } : unreadable(`facts are up to ${BOARD_LIMITS.maxFacts} names, each with up to ${BOARD_LIMITS.maxFactChars} characters of output`);
};

export const readHandBack = (body: unknown): Read<StepHandBack> => {
  const why = readTextField(body, "why");
  if (!("value" in why)) return why;
  const countsAsTry = isRecord(body) ? body.countsAsTry : undefined;
  return typeof countsAsTry === "boolean" ? { value: { why: why.value, countsAsTry } } : unreadable("countsAsTry is true or false");
};

// A manager's suggestion: one new line for one step's instructions, and why.
// The board checks it again (paths, rejected before, one at a time).
export const readSuggestionSent = (body: unknown): Read<SuggestionSent> => {
  if (!isRecord(body)) return unreadable("a suggestion is a JSON object");
  const { step, problem, evidence, change, why } = body;
  const isEvidence = Array.isArray(evidence) && evidence.length <= BOARD_LIMITS.maxScopeItems && evidence.every((item) => isText(item));
  if (!isText(step, MAX_ID) || !isText(problem) || !isEvidence || !isText(change) || !isText(why)) {
    return unreadable(`a suggestion has step, problem, evidence (a list of short texts), change (the one line to add to the step's instructions) and why, each text up to ${MAX_TEXT} characters`);
  }
  return { value: { step, problem, evidence, change, why } };
};

// The suggestion the page showed when Accept or Reject was pressed.
export const readSuggestionShown = (body: unknown): Read<SuggestionShown> => {
  const atIso = isRecord(body) ? body.atIso : undefined;
  const change = isRecord(body) ? body.change : undefined;
  return isText(atIso, MAX_ID) && isText(change) ? { value: { atIso, change } } : unreadable("atIso and change are the suggestion's, as the page showed it");
};

export const readSuggestionRejected = (body: unknown): Read<SuggestionRejected> => {
  const shown = readSuggestionShown(body);
  if (!("value" in shown)) return shown;
  const why = readTextField(body, "why");
  return "value" in why ? { value: { ...shown.value, why: why.value } } : why;
};
