import { describe, expect, test } from "bun:test";
import { briefingFor } from "../briefing";
import type { FhirTask } from "../fhir";
import { DONE } from "../shapes";
import type { Board, Change, Task, Visit, Workflow } from "../shapes";
import { accept, corrections, reject, suggest, topCandidate } from "../suggestions";
import type { Accepted, Proposed } from "../suggestions";
import { addTask, createBoard, taskOf } from "../tasks";

// build and review have instructions to change; test is a command the caller runs.
const WORKFLOW: Workflow = {
  steps: {
    build: { worker: "edit", instructions: "Build what the task says.", next: ["test"] },
    test: { run: "bun test", on_fail: "build", next: ["review"] },
    review: { worker: "read", instructions: "Review the change.", proof: ["tests"], next: [DONE, "build"] },
  },
  order: ["build", "test", "review"],
};

const NOW = "2026-03-01T10:00:00Z";

const ok = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused: ${change.refused.code}: ${change.refused.reason}`);
  return change.board;
};
const code = (change: Change | Accepted): string => ("refused" in change ? change.refused.code : "not refused");
const accepted = (result: Accepted) => {
  if ("refused" in result) throw new Error(`refused: ${result.refused.code}: ${result.refused.reason}`);
  return result;
};
const empty = () => ok(addTask(createBoard(WORKFLOW), { id: "T", title: "T", type: "task" }));
const patchTask = (board: Board, changes: Partial<Task>): Board => ({ ...board, tasks: board.tasks.map((each) => (each.id === "T" ? { ...each, ...changes } : each)) });
const visit = (step: string, move: string, extra: Partial<Visit> = {}): Visit => ({ step, atIso: NOW, move, proof: {}, ...extra });
const withVisits = (board: Board, ...visits: Visit[]): Board => patchTask(board, { history: [...taskOf(board, "T")!.history, ...visits] });

const fhir = (id: string): FhirTask => ({
  resourceType: "Task",
  id,
  status: "cancelled",
  intent: "order",
  businessStatus: { text: "build" },
  focus: { reference: "Task/T" },
  requester: { display: "board" },
  owner: { display: "loop-a" },
  authoredOn: NOW,
});
// Assignments on a step, each cancelled after a report that was refused (or, with no reason, a claim that ran out).
const refusedOn = (board: Board, step: string, ...reasons: (string | undefined)[]): Board => ({
  ...board,
  assignments: [...board.assignments, ...reasons.map((why, index) => ({ task: "T", step, fhir: fhir(`${step}-${board.assignments.length + index}`), isAccepted: false, ...(why !== undefined && { rejectedBecause: why }) }))],
});

describe("corrections", () => {
  test("a board with nothing corrected has none", () => {
    expect(corrections(empty())).toEqual([]);
    expect(corrections(withVisits(empty(), visit("build", "test"), visit("test", "review")))).toEqual([]);
  });

  test("a report that was refused is a correction of its step, and a claim that ran out isn't", () => {
    expect(corrections(refusedOn(empty(), "build", "no summary", undefined))).toEqual([{ step: "build", kind: "report refused", why: "no summary" }]);
  });

  test("a task sent back is a correction of the step it was sent back to", () => {
    const board = withVisits(empty(), visit("review", "build", { sentBack: true, note: "missed a case" }));
    expect(corrections(board)).toEqual([{ step: "build", kind: "sent back from review", why: "missed a case" }]);
  });

  test("a failed run, or a failed report, is a correction of the step that failed", () => {
    const board = withVisits(empty(), visit("test", "build", { sentBack: true, note: '"bun test" failed: 2 failing' }), visit("build", "build", { note: "failed: could not start" }));
    expect(corrections(board)).toEqual([
      { step: "test", kind: "failed", why: '"bun test" failed: 2 failing' },
      { step: "build", kind: "failed", why: "failed: could not start" },
    ]);
  });

  test("a held task is a correction of the step it is held at", () => {
    expect(corrections(patchTask(empty(), { step: "review", heldBecause: "review failed 2 times in a row" }))).toEqual([{ step: "review", kind: "held", why: "review failed 2 times in a row" }]);
  });

  test("skipped steps, closing, waits for spinoffs and steps the workflow doesn't have are not corrections", () => {
    const board = withVisits(
      empty(),
      visit("test", "review", { note: "skipped: test is for task", sentBack: true }),
      visit("review", DONE, { sentBack: true }),
      visit("review", "review", { spinoffs: [{ title: "x", details: "y" }] }),
      visit("gone", "build", { sentBack: true }),
    );
    expect(corrections(board)).toEqual([]);
  });

  test("come from every task's history, reports first and holds last", () => {
    const base = ok(addTask(empty(), { id: "U", title: "U", type: "task" }));
    const board = refusedOn(withVisits(base, visit("review", "build", { sentBack: true })), "review", "no decision");
    const held = { ...board, tasks: board.tasks.map((each) => (each.id === "U" ? { ...each, step: "build", heldBecause: "stuck", history: [visit("review", "build", { sentBack: true, note: "again" })] } : each)) };
    expect(corrections(held).map((each) => [each.step, each.kind])).toEqual([["review", "report refused"], ["build", "sent back from review"], ["build", "sent back from review"], ["build", "held"]]);
  });

  test("the board is not changed", () => {
    const board = withVisits(empty(), visit("review", "build", { sentBack: true }));
    const before = JSON.stringify(board);
    corrections(board);
    expect(JSON.stringify(board)).toBe(before);
  });
});

describe("topCandidate", () => {
  test("nothing corrected, or fewer than 3 times, has no candidate", () => {
    expect(topCandidate(empty())).toBeUndefined();
    expect(topCandidate(refusedOn(empty(), "build", "a", "b"))).toBeUndefined();
  });

  test("the step corrected 3 times is the candidate, with what the corrections were", () => {
    const board = withVisits(refusedOn(empty(), "build", "no summary"), visit("review", "build", { sentBack: true, note: "missed a case" }), visit("build", "build", { note: "failed: x" }));
    expect(topCandidate(board)).toEqual({
      step: "build",
      corrections: 3,
      byKind: { "report refused": 1, "sent back from review": 1, failed: 1 },
      recentReasons: ["report refused: no summary", "sent back from review: missed a case", "failed: failed: x"],
      instructionsNow: "Build what the task says.",
      rejectedBefore: [],
    });
  });

  test("the most corrected step wins, and the first one met wins a tie", () => {
    const board = refusedOn(refusedOn(empty(), "review", "a", "b", "c"), "build", "d", "e", "f", "g");
    expect(topCandidate(board)?.step).toBe("build");
    expect(topCandidate(refusedOn(refusedOn(empty(), "review", "a", "b", "c"), "build", "d", "e", "f"))?.step).toBe("review");
  });

  test("only the latest 6 different reasons are given, each cut at 200 characters", () => {
    const reasons = ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8"];
    expect(topCandidate(refusedOn(empty(), "build", ...reasons))?.recentReasons).toEqual(reasons.slice(2).map((each) => `report refused: ${each}`));
    expect(topCandidate(refusedOn(empty(), "build", "x".repeat(250), "y", "z"))?.recentReasons[0]).toBe(`report refused: ${"x".repeat(200)}`);
    expect(topCandidate(refusedOn(empty(), "build", "same", "same", "same"))?.recentReasons).toEqual(["report refused: same"]);
  });

  test("a step the board does itself has no instructions to show", () => {
    const candidate = topCandidate(refusedOn(empty(), "test", "a", "b", "c"));
    expect(candidate?.step).toBe("test");
    expect("instructionsNow" in candidate!).toBe(false);
  });

  test("lists the changes to that step that were rejected before", () => {
    const proposed = ok(suggest(refusedOn(empty(), "build", "a", "b", "c"), SUGGESTION));
    const board = ok(reject(proposed, "too vague"));
    expect(topCandidate(board)?.rejectedBefore).toEqual([{ change: SUGGESTION.change, rejectedBecause: "too vague" }]);
    expect(topCandidate(refusedOn(board, "review", "a", "b", "c", "d"))?.rejectedBefore).toEqual([]);
  });
});

const SUGGESTION = {
  step: "build",
  problem: "builds are sent back for missing tests",
  evidence: ["T-1 sent back from review", "T-2 sent back from review"],
  change: "Run the tests before you report, and say which ones you ran.",
  why: "most send-backs are for untested builds",
  by: "loop-a",
  atIso: NOW,
};
const suggested = (extra: Proposed = {}, board = empty()): Board => ok(suggest(board, { ...SUGGESTION, ...extra }));

describe("suggest", () => {
  test("puts one suggestion to a person, as it was written", () => {
    expect(suggested().suggestions.pending).toEqual(SUGGESTION);
  });

  test("the change is trimmed, and only the first 8 pieces of evidence are kept", () => {
    const board = suggested({ change: `  ${SUGGESTION.change}  `, evidence: Array.from({ length: 10 }, (_, index) => `case ${index + 1}`) });
    expect(board.suggestions.pending?.change).toBe(SUGGESTION.change);
    expect(board.suggestions.pending?.evidence).toEqual(Array.from({ length: 8 }, (_, index) => `case ${index + 1}`));
  });

  test("keys that aren't part of a suggestion are left out", () => {
    const loose = { ...SUGGESTION, extra: "x" };
    expect(ok(suggest(empty(), loose)).suggestions.pending).toEqual(SUGGESTION);
  });

  test("a suggestion with no evidence is still a suggestion", () => {
    expect(suggested({ evidence: [] }).suggestions.pending?.evidence).toEqual([]);
  });

  test("only one at a time, whoever it is from and whichever step it is for", () => {
    const board = suggested();
    const second = suggest(board, { ...SUGGESTION, step: "review", change: "Check that every requirement has a test." });
    expect(code(second)).toBe("pending");
    expect("refused" in second && second.refused.reason).toContain("build");
    expect("refused" in second && second.refused.reason).toContain("loop-a");
  });

  test("a suggestion that is missing something, or has the wrong kind of it, is refused", () => {
    const board = empty();
    (["step", "problem", "change", "why", "by", "evidence", "atIso"] as const).forEach((key) => {
      const { [key]: _left, ...without } = SUGGESTION;
      expect(code(suggest(board, without))).toBe("invalid");
    });
    expect(code(suggest(board, { ...SUGGESTION, evidence: "all of them" }))).toBe("invalid");
    expect(code(suggest(board, { ...SUGGESTION, evidence: [1, 2] }))).toBe("invalid");
    expect(code(suggest(board, { ...SUGGESTION, change: "   " }))).toBe("invalid");
    expect(code(suggest(board, { ...SUGGESTION, atIso: "soon" }))).toBe("invalid");
    expect(code(suggest(board, { ...SUGGESTION, change: "x ".repeat(200) }))).toBe("invalid");
  });

  test("a step without instructions to change, or that isn't there, is refused", () => {
    expect(code(suggest(empty(), { ...SUGGESTION, step: "test" }))).toBe("no-instructions");
    expect(code(suggest(empty(), { ...SUGGESTION, step: "nowhere" }))).toBe("no-instructions");
  });

  test("a machine path anywhere in it is refused", () => {
    expect(code(suggest(empty(), { ...SUGGESTION, change: "Open /Users/someone/app/a.ts first." }))).toBe("machine-path");
    expect(code(suggest(empty(), { ...SUGGESTION, evidence: ["see ~/notes"] }))).toBe("machine-path");
  });

  test("the board it was given is not changed", () => {
    const board = empty();
    const before = JSON.stringify(board);
    suggested({}, board);
    suggest(board, {});
    expect(JSON.stringify(board)).toBe(before);
  });
});

describe("a rejected suggestion is not proposed again", () => {
  const rejectedBoard = () => ok(reject(suggested(), "too vague"));

  test("the same change is refused, with why it was rejected", () => {
    const again = suggest(rejectedBoard(), SUGGESTION);
    expect(code(again)).toBe("rejected-before");
    expect("refused" in again && again.refused.reason).toContain("too vague");
  });

  test("so is one reworded to use 80% of the same words", () => {
    expect(code(suggest(rejectedBoard(), { ...SUGGESTION, change: "RUN the tests before you report, and say which tests you ran!" }))).toBe("rejected-before");
  });

  test("a different change to the same step is fine, and so is one that only shares some words", () => {
    expect(code(suggest(rejectedBoard(), { ...SUGGESTION, change: "Name every file you changed in your summary." }))).toBe("not refused");
    expect(code(suggest(rejectedBoard(), { ...SUGGESTION, change: "Run the tests before you report." }))).toBe("not refused");
  });

  test("the same words for another step are fine", () => {
    expect(code(suggest(rejectedBoard(), { ...SUGGESTION, step: "review" }))).toBe("not refused");
  });

  test("an accepted change doesn't keep others out", () => {
    const board = accepted(accept(suggested())).board;
    expect(code(suggest(board, SUGGESTION))).toBe("not refused");
  });
});

describe("accept", () => {
  test("hands back the step and the change for the caller to write, and the board keeps it as accepted", () => {
    const result = accepted(accept(suggested()));
    expect(result.step).toBe("build");
    expect(result.change).toBe(SUGGESTION.change);
    expect(result.board.suggestions.pending).toBeUndefined();
    expect(result.board.suggestions.accepted).toEqual([SUGGESTION]);
  });

  test("makes room for the next suggestion", () => {
    const board = accepted(accept(suggested())).board;
    expect(code(suggest(board, { ...SUGGESTION, change: "Name every file you changed in your summary." }))).toBe("not refused");
  });

  test("adds the change to the step's instructions as a new last line", () => {
    const { board } = accepted(accept(suggested()));
    expect(board.workflow.steps.build!.instructions).toBe(`Build what the task says.\n${SUGGESTION.change}`);
  });

  test("changes no other step, and not the order or anything else in the workflow", () => {
    const before = suggested();
    const { board } = accepted(accept(before));
    expect(board.workflow.steps.test).toBe(before.workflow.steps.test);
    expect(board.workflow.steps.review).toBe(before.workflow.steps.review);
    expect(board.workflow.steps.build).toEqual({ ...before.workflow.steps.build!, instructions: `Build what the task says.\n${SUGGESTION.change}` });
    expect(board.workflow.order).toEqual(before.workflow.order);
  });

  test("a second accepted change goes on its own line after the first", () => {
    const first = accepted(accept(suggested())).board;
    const second = accepted(accept(suggested({ change: "Name every file you changed in your summary." }, first))).board;
    expect(second.workflow.steps.build!.instructions).toBe(`Build what the task says.\n${SUGGESTION.change}\nName every file you changed in your summary.`);
    expect(second.suggestions.accepted).toHaveLength(2);
  });

  test("instructions that already end in a line break don't get a blank line", () => {
    const board = suggested();
    const withBreak = { ...board, workflow: { ...board.workflow, steps: { ...board.workflow.steps, build: { ...board.workflow.steps.build!, instructions: "Build what the task says.\n" } } } };
    expect(accepted(accept(withBreak)).board.workflow.steps.build!.instructions).toBe(`Build what the task says.\n${SUGGESTION.change}`);
  });

  test("the change reaches the briefing of that step", () => {
    const { board } = accepted(accept(suggested()));
    const atBuild = patchTask(board, { step: "build" });
    const briefing = briefingFor(atBuild, "T", {});
    expect("briefing" in briefing && briefing.briefing).toContain(`Build what the task says.\n${SUGGESTION.change}`);
  });

  test("a step that has no instructions any more is refused, and the suggestion stays to be rejected", () => {
    const board = suggested();
    const without = { ...board, workflow: { ...board.workflow, steps: { ...board.workflow.steps, build: { worker: "edit" as const, next: ["test"] } } } };
    const result = accept(without);
    expect(code(result)).toBe("no-instructions");
    expect("refused" in result && result.refused.reason).toContain("build");
    expect(without.suggestions.pending).toBeDefined();
    expect(code(reject(without, "the step changed"))).toBe("not refused");
  });

  test("with nothing waiting is refused", () => {
    expect(code(accept(empty()))).toBe("no-suggestion");
  });

  test("the board it was given is not changed", () => {
    const board = suggested();
    const before = JSON.stringify(board);
    accept(board);
    expect(JSON.stringify(board)).toBe(before);
  });
});

describe("reject", () => {
  test("keeps the suggestion with why it was rejected, and the suggestion's own why stays", () => {
    const board = ok(reject(suggested(), "too vague"));
    expect(board.suggestions.pending).toBeUndefined();
    expect(board.suggestions.rejected).toEqual([{ ...SUGGESTION, rejectedBecause: "too vague" }]);
    expect(board.suggestions.rejected[0]!.why).toBe(SUGGESTION.why);
    expect(board.suggestions.accepted).toEqual([]);
  });

  test("with no reason says so", () => {
    expect(ok(reject(suggested(), "  ")).suggestions.rejected[0]!.rejectedBecause).toBe("no reason given");
  });

  test("makes room for a different suggestion", () => {
    const board = ok(reject(suggested(), "too vague"));
    expect(code(suggest(board, { ...SUGGESTION, change: "Name every file you changed in your summary." }))).toBe("not refused");
  });

  test("a reason with a machine path, or too long, is refused and the suggestion stays", () => {
    const board = suggested();
    expect(code(reject(board, "see /Users/someone/notes"))).toBe("machine-path");
    expect(code(reject(board, "x".repeat(400)))).toBe("invalid");
  });

  test("with nothing waiting is refused", () => {
    expect(code(reject(empty(), "no"))).toBe("no-suggestion");
  });

  test("the board it was given is not changed", () => {
    const board = suggested();
    const before = JSON.stringify(board);
    reject(board, "no");
    expect(JSON.stringify(board)).toBe(before);
  });
});
