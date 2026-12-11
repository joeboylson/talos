// An assignment is an HL7 FHIR R5 Task (https://hl7.org/fhir/R5/task.html):
// who asked, who has it, its step, when it ran, and what came of it. Only the
// parts assignments use are here. If FHIR gets in the way, the A2A protocol's
// Task is the fallback (docs/TASKS.md, 105).
import { ASSIGNMENT_LIMITS as LIMITS } from "./limits";

// FHIR's statuses that assignments go through, and how one may change. The
// others (draft, received, accepted, rejected, ready, on-hold,
// entered-in-error) aren't used: FHIR lets a Task use only some of them.
export const ASSIGNMENT_STATUSES = ["requested", "in-progress", "completed", "failed", "cancelled"] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];
const CHANGES: Record<AssignmentStatus, readonly AssignmentStatus[]> = {
  requested: ["in-progress", "cancelled"],
  "in-progress": ["completed", "failed", "cancelled"],
  completed: [],
  failed: [],
  cancelled: [],
};
export const canChange = (from: AssignmentStatus, to: AssignmentStatus): boolean => CHANGES[from].includes(to);
export const isOpen = (status: AssignmentStatus): boolean => CHANGES[status].length > 0;

// What a report can say, each as a short text: one summary, the files (or
// other things) changed, the checks run, a review's decision, and notes for
// whoever is next, and findings: something another task has to know.
export const OUTPUT_TYPES = ["summary", "file", "check", "decision", "note", "finding"] as const;
export type OutputType = (typeof OUTPUT_TYPES)[number];
export const CHECK_PATTERN = /^(pass|fail|skipped): \S/;
// "pass", or "next:<step>"; the step is the one capture. "send-back:<step>" is
// the old spelling of "next:<step>" and is still accepted.
export const DECISION_PATTERN = /^(?:pass|(?:next|send-back):(\S+))$/;
// "<task id>: <what it has to know>"
export const FINDING_PATTERN = /^([\w.-]+): \S/;

type Text = { text: string };
export type FhirTask = {
  resourceType: "Task";
  id: string;
  status: AssignmentStatus;
  intent: "order";
  businessStatus: Text;
  focus: { reference: string };
  requester: { display: string };
  owner: { display: string };
  authoredOn: string;
  executionPeriod?: { start: string; end?: string };
  statusReason?: Text;
  output?: { type: Text; valueString: string }[];
  note?: Text[];
};

const textEncoder = new TextEncoder();
const isTime = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// Why a sent report can't be taken for the assignment kept, or none. It has to
// be the same assignment, finished, with its outputs in the shapes above, and
// short. A finished report can't change.
export const reportProblems = (sent: unknown, kept: FhirTask, { needsChecks, needsDecision }: { needsChecks: boolean; needsDecision: boolean }): string[] => {
  if (!isRecord(sent)) return ["a report is a FHIR Task, as JSON"];
  const outputs = Array.isArray(sent.output) ? sent.output : [];
  const typed = (type: OutputType) => outputs.filter((output) => isRecord(output) && isRecord(output.type) && output.type.text === type);
  const reason = isRecord(sent.statusReason) ? sent.statusReason.text : undefined;
  const checks: [boolean, string][] = [
    [sent.resourceType === "Task", 'resourceType is "Task"'],
    [sent.id === kept.id, `id is "${kept.id}"`],
    [sent.intent === "order", 'intent is "order"'],
    [JSON.stringify([sent.focus, sent.businessStatus, sent.requester, sent.owner]) === JSON.stringify([kept.focus, kept.businessStatus, kept.requester, kept.owner]), "focus, businessStatus, requester and owner stay as they were"],
    [(sent.status === "completed" || sent.status === "failed") && canChange(kept.status, sent.status), `status is "completed" or "failed", and this one is ${kept.status}`],
    [isRecord(sent.executionPeriod) && sent.executionPeriod.start === kept.executionPeriod?.start && isTime(sent.executionPeriod.end), "executionPeriod keeps its start and has an end"],
    [sent.status !== "failed" || (typeof reason === "string" && reason.trim() !== "" && reason.length <= LIMITS.maxTextLength), "a failed report says why in statusReason.text"],
    [Array.isArray(sent.output ?? []), "output is a list"],
    [
      outputs.every((output) => isRecord(output) && isRecord(output.type) && OUTPUT_TYPES.includes(output.type.text as OutputType) && typeof output.valueString === "string" && output.valueString.trim() !== "" && output.valueString.length <= LIMITS.maxTextLength),
      `each output has type.text (${OUTPUT_TYPES.join(", ")}) and a valueString of up to ${LIMITS.maxTextLength} characters`,
    ],
    [typed("summary").length === 1, "one summary output"],
    [typed("check").every((output) => CHECK_PATTERN.test(String(output.valueString))), 'checks read "pass: <what>", "fail: <what>" or "skipped: <what>"'],
    [typed("finding").every((output) => FINDING_PATTERN.test(String(output.valueString))), 'findings read "<task id>: <what that task has to know>"'],
    [sent.status !== "completed" || !needsChecks || typed("check").length > 0, "a completed report has at least one check"],
    [sent.status !== "completed" || !needsDecision || (typed("decision").length === 1 && DECISION_PATTERN.test(String(typed("decision")[0]!.valueString))), 'a completed review has one decision: "pass" or "next:<step>"'],
    [textEncoder.encode(JSON.stringify(sent)).length <= LIMITS.maxReportBytes, `the report is at most ${LIMITS.maxReportBytes} bytes`],
  ];
  return checks.filter(([isMet]) => !isMet).map(([, rule]) => rule);
};

// How to write a report, for whoever does the work.
export const REPORT_FORMAT = [
  "Send the assignment back as a FHIR R5 Task (JSON), with what's already in it and:",
  '- status: "completed", or "failed" with statusReason.text saying why',
  "- executionPeriod: its start, and end: now",
  `- output: [{ type: { text }, valueString }], each value up to ${LIMITS.maxTextLength} characters:`,
  "  - summary: exactly one, what was done in a sentence",
  "  - file: each thing changed",
  '  - check: "pass: <what>", "fail: <what>" or "skipped: <what>", one per check',
  '  - decision: in a review, "pass" or "next:<step>"',
  "  - note: what whoever is next needs to know",
  '  - finding: "<task id>: <what>", something you found that another task has to know; it reaches that task as a note',
  `The whole report is at most ${LIMITS.maxReportBytes} bytes.`,
].join("\n");
