import { describe, expect, test } from "bun:test";
import { DECISION_PATTERN, REPORT_FORMAT, canChange, isOpen, reportProblems, type FhirTask } from "../fhir";
import { ASSIGNMENT_LIMITS } from "../limits";

const AT = "2026-12-01T10:00:00.000Z";
const LATER = "2026-12-01T10:05:00.000Z";
const none = { needsChecks: false, needsDecision: false };

const kept: FhirTask = {
  resourceType: "Task",
  id: "a1",
  status: "in-progress",
  intent: "order",
  businessStatus: { text: "building" },
  focus: { reference: "Task/t1" },
  requester: { display: "lead" },
  owner: { display: "baker" },
  authoredOn: AT,
  executionPeriod: { start: AT },
};
const report = (more: Record<string, unknown> = {}) => ({
  ...kept,
  status: "completed",
  executionPeriod: { start: AT, end: LATER },
  output: [{ type: { text: "summary" }, valueString: "Baked it" }, { type: { text: "check" }, valueString: "pass: it rose" }],
  ...more,
});
const decided = (value: string) => report({ output: [{ type: { text: "summary" }, valueString: "Checked" }, { type: { text: "decision" }, valueString: value }] });

describe("statuses", () => {
  test("only the changes FHIR allows", () => {
    expect(canChange("requested", "in-progress")).toBe(true);
    expect(canChange("in-progress", "completed")).toBe(true);
    expect(canChange("completed", "failed")).toBe(false);
    expect(isOpen("in-progress")).toBe(true);
    expect(isOpen("completed")).toBe(false);
  });
});

describe("reportProblems", () => {
  test("a good report has no problems", () => {
    expect(reportProblems(report(), kept, { needsChecks: true, needsDecision: false })).toEqual([]);
  });

  const broken: [string, unknown, string][] = [
    ["not an object", "done", "a report is a FHIR Task"],
    ["another assignment's id", report({ id: "a9" }), 'id is "a1"'],
    ["a changed step", report({ businessStatus: { text: "done" } }), "stay as they were"],
    ["still in progress", report({ status: "in-progress" }), 'status is "completed" or "failed"'],
    ["no end time", report({ executionPeriod: { start: AT } }), "has an end"],
    ["a new start time", report({ executionPeriod: { start: LATER, end: LATER } }), "keeps its start"],
    ["a failure with no reason", report({ status: "failed" }), "says why"],
    ["no summary", report({ output: [{ type: { text: "check" }, valueString: "pass: x" }] }), "one summary"],
    ["an unknown output", report({ output: [{ type: { text: "summary" }, valueString: "x" }, { type: { text: "mood" }, valueString: "good" }] }), "each output has type.text"],
    ["a long output", report({ output: [{ type: { text: "summary" }, valueString: "x".repeat(ASSIGNMENT_LIMITS.maxTextLength + 1) }] }), "up to 300 characters"],
    ["a vague check", report({ output: [{ type: { text: "summary" }, valueString: "x" }, { type: { text: "check" }, valueString: "looks fine" }] }), 'checks read "pass: <what>"'],
    ["a vague finding", report({ output: [{ type: { text: "summary" }, valueString: "x" }, { type: { text: "finding" }, valueString: "crust is hard" }] }), "findings read"],
    ["too big", report({ note: Array.from({ length: 40 }, () => ({ text: "y".repeat(200) })) }), "at most 4000 bytes"],
  ];
  test.each(broken)("one with %s says what to fix", (_name, sent, said) => {
    expect(reportProblems(sent, kept, none).join("\n")).toContain(said);
  });

  test("checks are only needed where asked", () => {
    const noChecks = report({ output: [{ type: { text: "summary" }, valueString: "x" }] });
    expect(reportProblems(noChecks, kept, none)).toEqual([]);
    expect(reportProblems(noChecks, kept, { needsChecks: true, needsDecision: false }).join()).toContain("at least one check");
  });

  test("a finished report can't be sent again", () => {
    expect(reportProblems(report(), { ...kept, status: "completed" }, none).join()).toContain("this one is completed");
  });
});

describe("decisions", () => {
  const review = { needsChecks: false, needsDecision: true };

  test("pass, next:<step> and the old send-back:<step> are accepted", () => {
    for (const value of ["pass", "next:building", "send-back:building"]) expect(reportProblems(decided(value), kept, review)).toEqual([]);
  });

  test("anything else, or none, is not", () => {
    for (const value of ["next:", "next: building", "back:building", "pass:building", "maybe"]) expect(reportProblems(decided(value), kept, review).join()).toContain('"pass" or "next:<step>"');
    expect(reportProblems(report(), kept, review).join()).toContain("one decision");
  });

  test("the step is the one capture, for both spellings", () => {
    expect(DECISION_PATTERN.exec("next:building")?.[1]).toBe("building");
    expect(DECISION_PATTERN.exec("send-back:building")?.[1]).toBe("building");
    expect(DECISION_PATTERN.exec("pass")?.[1]).toBeUndefined();
  });
});

describe("the report format", () => {
  test("names every rule a report is held to", () => {
    for (const said of ["completed", "failed", "statusReason", "summary", "check", "decision", "next:<step>", "4000"]) expect(REPORT_FORMAT).toContain(said);
  });
});
