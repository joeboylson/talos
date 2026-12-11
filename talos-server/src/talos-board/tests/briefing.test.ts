import { describe, expect, test } from "bun:test";
import { BRIEFING_BUDGET_CHARS, KEEP_WHOLE, briefingFor } from "../briefing";
import type { Briefing } from "../briefing";
import { REPORT_FORMAT, type FhirTask } from "../fhir";
import { DONE } from "../shapes";
import type { Board, Change, Note, Requirement, Task, Visit, Workflow } from "../shapes";
import { addTask, createBoard } from "../tasks";
import type { NewTask } from "../tasks";

const WORKFLOW: Workflow = {
  steps: {
    plan: { worker: "read", instructions: "Plan it.", next: ["build", DONE] },
    build: { worker: "edit", instructions: "Build it.", next: ["review"] },
    review: { worker: "read", instructions: "Check it.", proof: ["tests", "lint"], spinoff_to: "build", max_passes: 2, next: ["accept", "build"] },
    accept: { worker: "read", instructions: "Tick what you own.", ticks: true, next: [DONE] },
    lean: { worker: "read", instructions: "Keep it short.", inputs: ["requirements"], next: [DONE] },
    test: { run: "tests", next: ["review"] },
  },
  order: ["plan", "build", "review", "accept", "lean", "test"],
};

const NOW = "2026-03-01T10:00:00Z";
const ok = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused: ${change.refused.code}: ${change.refused.reason}`);
  return change.board;
};
const add = (board: Board, id: string, extra: Partial<NewTask> = {}) => ok(addTask(board, { id, title: `Title of ${id}`, type: "task", ...extra }));
const patch = (board: Board, id: string, changes: Partial<Task>): Board => ({ ...board, tasks: board.tasks.map((each) => (each.id === id ? { ...each, ...changes } : each)) });
const visit = (step: string, move: string, extra: Partial<Visit> = {}): Visit => ({ step, atIso: NOW, move, proof: {}, ...extra });
const note = (text: string, task = "T"): Note => ({ task, by: "agent (review)", atIso: NOW, text });
const req = (id: string, owner: string, ticked = false): Requirement => ({ id, text: `text of ${id}`, owner, ...(ticked && { tickedBy: owner, tickedAt: NOW, proof: "seen it" }) });
const taskAt = (step: string, extra: Partial<NewTask> = {}, changes: Partial<Task> = {}) => patch(add(createBoard(WORKFLOW), "T", extra), "T", { step, ...changes });

const text = (briefing: Briefing): string => {
  if ("refused" in briefing) throw new Error(`refused: ${briefing.refused.code}: ${briefing.refused.reason}`);
  return briefing.briefing;
};
const briefing = (board: Board, facts: Record<string, string> = {}, id = "T") => text(briefingFor(board, id, facts));
const code = (result: Briefing) => ("refused" in result ? result.refused.code : "not refused");

describe("briefingFor: what it holds", () => {
  test("the task, where it is, whose it is, and the step's instructions and report format", () => {
    const board = patch(add(taskAt("review"), "C", { parent: "T" }), "C", { step: "build" });
    expect(briefing(board)).toContain('You are working task T "Title of T", at the review step.');
    expect(briefing(board, {}, "C")).toContain("It is part of T.");
    expect(briefing(board)).toContain("Your step, review:\nCheck it.");
    expect(briefing(board)).toContain(REPORT_FORMAT);
  });

  test("references", () => {
    expect(briefing(taskAt("review", { refs: { ticket: "A-1", spec: "docs/x.md" } }))).toContain("Its references:\n- ticket: A-1\n- spec: docs/x.md");
  });

  test("requirements, ticked or not, and whose they are", () => {
    const shown = briefing(taskAt("review", { requirements: [req("R1", "worker", true), req("R2", "worker"), req("R3", "product")] }));
    expect(shown).toContain(`- R1 [owner: worker] TICKED by worker at ${NOW} (proof: seen it): text of R1`);
    expect(shown).toContain("- R2 [owner: worker] not ticked: text of R2");
    expect(shown).toContain("- R3 [owner: product] not ticked (product ticks it, not you): text of R3");
  });

  test("sub-tasks, and how each is now or how it ended", () => {
    const board = patch(
      patch(patch(add(add(add(taskAt("review"), "T-1", { parent: "T", type: "spinoff" }), "T-2", { parent: "T" }), "T-3", { parent: "T" }), "T-1", { step: DONE, history: [visit("review", "build", { note: "skipped: nothing" }), visit("review", DONE, { note: "all good" })] }), "T-2", { heldBecause: "build failed 2 times in a row" }),
      "T-3",
      { step: "build" },
    );
    const shown = briefing(board);
    expect(shown).toContain('- T-1 (spinoff) "Title of T-1": done — ended at review; last said: all good');
    expect(shown).toContain('- T-2 (task) "Title of T-2": held (build failed 2 times in a row)');
    expect(shown).toContain('- T-3 (task) "Title of T-3": build');
  });

  test("history, oldest first, with the notes, proof, send-backs, spinoffs and follow-ups of each visit", () => {
    const history = [
      visit("build", "review", { note: "built it", proof: { "file 1": "src/a.ts" } }),
      visit("review", "build", { note: "tests fail", sentBack: true, spinoffs: [{ title: "fix x", details: "d" }], followups: [{ title: "tidy y", details: "d" }] }),
    ];
    const shown = briefing(taskAt("review", {}, { history }));
    expect(shown).toContain(`- build -> review at ${NOW}: built it\n  file 1: src/a.ts`);
    expect(shown).toContain(`- review -> build (sent back) at ${NOW}: tests fail\n  spinoffs made: fix x\n  follow-ups noted: tidy y`);
    expect(shown.indexOf("built it")).toBeLessThan(shown.indexOf("tests fail"));
  });

  test("a worker's visit names its assignment, and its report's outputs are read from there", () => {
    const fhir = { resourceType: "Task", id: "a1", status: "completed", intent: "order", output: [{ type: { text: "summary" }, valueString: "built it" }, { type: { text: "check" }, valueString: "pass: tests" }] } as unknown as FhirTask;
    const board = { ...taskAt("review", {}, { history: [visit("build", "review", { note: "built it", proof: { assignment: "a1" } })] }), assignments: [{ task: "T", step: "build", fhir, isAccepted: true }] };
    expect(briefing(board)).toContain(`- build -> review at ${NOW}: built it\n  assignment: a1\n  summary 1: built it\n  check 2: pass: tests`);
  });

  test("the task's own notes, and no one else's", () => {
    const board = { ...taskAt("review"), notes: [note("mind the cache"), note("about another task", "U")] };
    expect(briefing(board)).toContain("Notes left on it:\n- agent (review) at " + NOW + ": mind the cache");
    expect(briefing(board)).not.toContain("about another task");
  });

  test("a section with nothing in it isn't there", () => {
    const shown = briefing(taskAt("review"));
    for (const title of ["Its references:", "Its requirements:", "Its sub-tasks", "What has been done", "Notes left on it:", "Facts"]) expect(shown).not.toContain(title);
  });
});

describe("briefingFor: facts", () => {
  test("facts are marked as facts, with the line that facts are proof", () => {
    const shown = briefing(taskAt("review"), { tests: "passing: 12 pass", diff: "2 files changed\nsrc/a.ts" });
    expect(shown).toContain("Facts the board gathered just now:\n- tests (a fact):\n  passing: 12 pass\n- diff (a fact):\n  2 files changed\n  src/a.ts");
    expect(shown).toContain("facts ARE proof");
  });

  test("with no facts there is nothing about them", () => {
    expect(briefing(taskAt("review"))).not.toContain("(a fact)");
    expect(briefing(taskAt("review"))).not.toContain("facts ARE proof");
  });

  test("facts are always given, whatever the step's inputs", () => {
    expect(briefing(taskAt("lean"), { tests: "passing" })).toContain("- tests (a fact):");
  });
});

describe("briefingFor: inputs", () => {
  const full = (step: string) => ({
    ...taskAt(step, { refs: { ticket: "A-1" }, requirements: [req("R1", "worker")] }, { history: [visit("plan", "build", { note: "planned" })] }),
    notes: [note("mind the cache")],
  });
  const withChild = (board: Board) => add(board, "T-1", { parent: "T" });

  test("a step without inputs gets all of them", () => {
    const shown = briefing(withChild(full("review")));
    for (const title of ["Its references:", "Its requirements:", "Its sub-tasks", "What has been done", "Notes left on it:"]) expect(shown).toContain(title);
  });

  test("a step with inputs gets only those", () => {
    const shown = briefing(withChild(full("lean")));
    expect(shown).toContain("Its requirements:");
    for (const title of ["Its references:", "Its sub-tasks", "What has been done", "Notes left on it:"]) expect(shown).not.toContain(title);
  });

  test("the task, the instructions and the report format are given whatever the inputs", () => {
    const shown = briefing(full("lean"));
    expect(shown).toContain('You are working task T "Title of T"');
    expect(shown).toContain("Your step, lean:\nKeep it short.");
    expect(shown).toContain(REPORT_FORMAT);
  });
});

describe("briefingFor: how the report is read", () => {
  test("a step with one way on needs no decision; one with several requires it", () => {
    expect(briefing(taskAt("build"))).toContain("finished, it moves to review; no decision needed");
    expect(briefing(taskAt("review"))).toContain('REQUIRED: exactly one decision output. "pass" moves the task to accept; "next:<step>" moves it to one of: build');
  });

  test("done is offered only to a task with nothing under it and nothing to tick", () => {
    expect(briefing(taskAt("plan"))).toContain('moves it to one of: done');
    expect(briefing(taskAt("plan", { requirements: [req("R1", "worker")] }))).toContain('finished, it moves to build; decision "pass"');
    expect(briefing(add(taskAt("plan"), "T-1", { parent: "T" }))).toContain('finished, it moves to build; decision "pass"');
  });

  test("spinoffs are offered, until the final pass", () => {
    expect(briefing(taskAt("review"))).toContain('note "spinoff: <short title> | <what to fix>": each becomes a new task at build');
    const last = taskAt("review", {}, { history: [visit("review", "review", { spinoffs: [{ title: "a", details: "b" }] })] });
    expect(briefing(last)).toContain("THIS IS THE FINAL PASS at review: make no spinoffs");
    expect(briefing(last)).not.toContain('note "spinoff: <short title>');
  });

  test("a step with no spinoffs says nothing about them", () => {
    expect(briefing(taskAt("build"))).not.toContain("spinoff");
  });

  test("a spinoff is told its new problems are follow-ups", () => {
    expect(briefing(taskAt("build", { type: "spinoff" }))).toContain("you are a spinoff");
    expect(briefing(taskAt("build"))).not.toContain("you are a spinoff");
  });

  test("ticks are explained on a ticking step with requirements, and only there", () => {
    expect(briefing(taskAt("accept", { requirements: [req("R1", "worker")] }))).toContain('check "pass: <requirement id> <proof>" ticks a requirement you own');
    expect(briefing(taskAt("review", { requirements: [req("R1", "worker")] }))).not.toContain("ticks a requirement you own");
    expect(briefing(taskAt("accept"))).not.toContain("ticks a requirement you own");
  });

  test("what the step's checks cover, the limits, questions, findings and machine paths", () => {
    const shown = briefing(taskAt("review"));
    expect(shown).toContain("your checks cover: tests, lint");
    expect(shown).toContain("every valueString is at most 300 characters");
    expect(shown).toContain('note "question: <question>"');
    expect(shown).toContain('finding "<task id>: <what>"');
    expect(shown).toContain("never a path from your machine");
    expect(briefing(taskAt("build"))).not.toContain("your checks cover");
  });
});

describe("briefingFor: size", () => {
  const big = (count: number, size: number): Visit[] => Array.from({ length: count }, (_, index) => visit("build", "review", { note: `said-${index}`, proof: { log: `big-${index}-${"x".repeat(size)}` } }));

  test("under the budget nothing is trimmed", () => {
    const shown = briefing(taskAt("review", {}, { history: big(10, 5_000) }));
    expect(shown.length).toBeLessThan(BRIEFING_BUDGET_CHARS);
    for (let index = 0; index < 10; index++) expect(shown).toContain(`big-${index}-`);
  });

  test("past the budget, older history is a line each and the newest stay whole", () => {
    const shown = briefing(taskAt("review", {}, { history: big(10, 14_000) }));
    expect(shown.length).toBeLessThanOrEqual(BRIEFING_BUDGET_CHARS);
    const older = 10 - KEEP_WHOLE;
    for (let index = 0; index < older; index++) {
      expect(shown).toContain(`- build -> review: said-${index}`);
      expect(shown).not.toContain(`big-${index}-`);
    }
    for (let index = older; index < 10; index++) expect(shown).toContain(`big-${index}-`);
  });

  test("a short history is never trimmed to fewer than the newest few whole", () => {
    const shown = briefing(taskAt("review", {}, { history: big(KEEP_WHOLE, 20_000) }));
    for (let index = 0; index < KEEP_WHOLE; index++) expect(shown).toContain(`big-${index}-`);
  });

  test("when the history isn't what is big, only the newest notes are kept", () => {
    const notes = Array.from({ length: 200 }, (_, index) => note(`note-${index}-${"y".repeat(1_000)}`));
    const shown = briefing({ ...taskAt("review"), notes });
    expect(shown.length).toBeLessThanOrEqual(BRIEFING_BUDGET_CHARS);
    expect(shown).toContain("note-199-");
    expect(shown).toContain("note-180-");
    expect(shown).not.toContain("note-179-");
  });
});

describe("briefingFor: refused", () => {
  test("a task that isn't there", () => {
    expect(code(briefingFor(taskAt("review"), "nope", {}))).toBe("unknown-task");
  });

  test("a step no worker does has no briefing", () => {
    expect(code(briefingFor(taskAt("test"), "T", {}))).toBe("no-worker");
  });

  test("the board is not changed", () => {
    const board = taskAt("review", { requirements: [req("R1", "worker")] });
    const before = JSON.stringify(board);
    briefing(board, { tests: "passing" });
    expect(JSON.stringify(board)).toBe(before);
  });
});
