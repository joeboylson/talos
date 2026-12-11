import { describe, expect, test } from "bun:test";
import { claim, expireClaims } from "../claims";
import type { FhirTask } from "../fhir";
import { giveStep } from "../give";
import type { Given, Giving } from "../give";
import { applyReport } from "../report-flow";
import { DONE } from "../shapes";
import type { Assignment, Board, Change, Task, Workflow } from "../shapes";
import { addTask, createBoard, taskOf } from "../tasks";

// plan and build are done by workers; check is a command the caller runs and shares
// build's lock; gate waits for a signal; note is only for memos; sign ticks requirements.
const WORKFLOW: Workflow = {
  steps: {
    plan: { worker: "read", instructions: "Plan it.", next: ["build"] },
    build: { worker: "edit", lock: "folder", instructions: "Build it.", next: ["check"] },
    check: { run: "tests", lock: "folder", next: ["gate"] },
    gate: { wait: "approved", next: ["note"] },
    note: { worker: "read", for: ["memo"], next: ["sign"] },
    sign: { worker: "read", ticks: true, next: [DONE] },
  },
  order: ["plan", "build", "check", "gate", "note", "sign"],
};

const NOW = "2026-03-01T10:00:00Z";
const LATER = "2026-03-01T11:00:00Z";
const GIVE: Giving = { by: "loop-a", atIso: NOW, untilIso: LATER };

const ok = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused: ${change.refused.code}: ${change.refused.reason}`);
  return change.board;
};
const given = (result: Given) => {
  if ("refused" in result) throw new Error(`refused: ${result.refused.code}: ${result.refused.reason}`);
  return result;
};
const code = (result: Given): string => ("refused" in result ? result.refused.code : "not refused");
const add = (board: Board, id: string, step: string, type = "task") => {
  const added = ok(addTask(board, { id, title: id, type }));
  return { ...added, tasks: added.tasks.map((each) => (each.id === id ? { ...each, step } : each)) };
};
const patch = (board: Board, id: string, changes: Partial<Task>): Board => ({ ...board, tasks: board.tasks.map((each) => (each.id === id ? { ...each, ...changes } : each)) });
const task = (board: Board, id: string) => taskOf(board, id)!;
const empty = () => createBoard(WORKFLOW);
const oldAssignment = (id: string): Assignment => {
  const fhir: FhirTask = {
    resourceType: "Task",
    id,
    status: "completed",
    intent: "order",
    businessStatus: { text: "plan" },
    focus: { reference: "Task/X" },
    requester: { display: "board" },
    owner: { display: "loop-b" },
    authoredOn: NOW,
    executionPeriod: { start: NOW, end: NOW },
  };
  return { task: "X", step: "plan", fhir, isAccepted: true };
};

const assignmentOf = (id: string, taskId: string, status: FhirTask["status"]): Assignment => ({
  ...oldAssignment(id),
  task: taskId,
  fhir: { ...oldAssignment(id).fhir, status, focus: { reference: `Task/${taskId}` } },
  isAccepted: false,
});

describe("giveStep: what it gives out", () => {
  test("makes an assignment, a FHIR Task in progress from the time it was given, owned by who took it", () => {
    const result = given(giveStep(add(empty(), "T", "plan"), "T", GIVE));
    expect(result.assignment).toEqual({
      task: "T",
      step: "plan",
      isAccepted: false,
      fhir: {
        resourceType: "Task",
        id: "a1",
        status: "in-progress",
        intent: "order",
        businessStatus: { text: "plan" },
        focus: { reference: "Task/T" },
        requester: { display: "board" },
        owner: { display: "loop-a" },
        authoredOn: NOW,
        executionPeriod: { start: NOW },
      },
    });
    expect(result.board.assignments).toEqual([result.assignment]);
  });

  test("claims the task for them until the time, and the claim names the assignment", () => {
    const result = given(giveStep(add(empty(), "T", "plan"), "T", GIVE));
    expect(task(result.board, "T").claim).toEqual({ by: "loop-a", assignment: "a1", untilIso: LATER });
  });

  test("hands back the briefing for the step", () => {
    const { briefing } = given(giveStep(add(empty(), "T", "build"), "T", GIVE));
    expect(briefing).toContain('You are working task T "T", at the build step.');
    expect(briefing).toContain("Your step, build:\nBuild it.");
  });

  test("the facts the caller gathered are in the briefing, marked as facts", () => {
    const { briefing } = given(giveStep(add(empty(), "T", "plan"), "T", { ...GIVE, facts: { stock: "12 left" } }));
    expect(briefing).toContain("- stock (a fact):");
    expect(briefing).toContain("12 left");
  });

  test("the report it asks for can be taken straight away", () => {
    const result = given(giveStep(add(empty(), "T", "plan"), "T", GIVE));
    const report = { status: "completed", output: [{ type: { text: "summary" }, valueString: "planned" }] };
    const taken = applyReport(result.board, "T", report, { nowIso: LATER, by: "loop-a" });
    expect("refused" in taken).toBe(false);
    expect(task(taken.board, "T")).toMatchObject({ step: "build" });
    expect(taken.board.assignments[0]).toMatchObject({ isAccepted: true, fhir: { id: "a1", status: "completed" } });
  });

  test("the board it was given is not changed", () => {
    const board = add(empty(), "T", "plan");
    const before = JSON.stringify(board);
    giveStep(board, "T", GIVE);
    giveStep(board, "nope", GIVE);
    expect(JSON.stringify(board)).toBe(before);
  });
});

describe("giveStep: ids are never reused", () => {
  test("a task's second assignment, after the first was cancelled, is a2", () => {
    const first = given(giveStep(add(empty(), "T", "plan"), "T", GIVE));
    const reopened = ok(expireClaims(first.board, "2026-03-01T12:00:00Z"));
    expect(reopened.assignments[0]!.fhir.status).toBe("cancelled");
    const second = given(giveStep(reopened, "T", { ...GIVE, atIso: "2026-03-01T12:00:00Z", untilIso: "2026-03-01T13:00:00Z" }));
    expect(second.assignment.fhir.id).toBe("a2");
    expect(second.board.assignments.map((each) => each.fhir.id)).toEqual(["a1", "a2"]);
  });

  test("different tasks get different ids too", () => {
    const board = given(giveStep(add(add(empty(), "A", "plan"), "B", "plan"), "A", GIVE)).board;
    expect(given(giveStep(board, "B", GIVE)).assignment.fhir.id).toBe("a2");
  });

  test("it goes on from the highest id the board has, even from another source", () => {
    const board = { ...add(empty(), "T", "plan"), assignments: [oldAssignment("a7"), oldAssignment("a3"), oldAssignment("other")] };
    expect(given(giveStep(board, "T", GIVE)).assignment.fhir.id).toBe("a8");
  });
});

describe("giveStep: refusals leave nothing given", () => {
  const refusedAndUntouched = (board: Board, taskId: string, expected: string, giving: Giving = GIVE) => {
    const before = JSON.stringify(board);
    const result = giveStep(board, taskId, giving);
    expect(code(result)).toBe(expected);
    expect("board" in result).toBe(false);
    expect(JSON.stringify(board)).toBe(before);
  };

  test("a task that isn't there, or is done", () => {
    refusedAndUntouched(empty(), "nope", "unknown-task");
    refusedAndUntouched(add(empty(), "T", DONE), "T", "done");
  });

  test("a held task", () => {
    const board = patch(add(empty(), "T", "plan"), "T", { heldBecause: "plan failed 2 times in a row" });
    const result = giveStep(board, "T", GIVE);
    expect(code(result)).toBe("held");
    expect("refused" in result && result.refused.reason).toContain("plan failed 2 times in a row");
    refusedAndUntouched(board, "T", "held");
  });

  test("a waiting task: an open sub-task, or a task it comes after", () => {
    const withChild = patch(add(add(empty(), "T", "plan"), "T-1", "plan"), "T-1", { parent: "T" });
    refusedAndUntouched(withChild, "T", "waiting");
    const after = patch(add(add(empty(), "X", "plan"), "T", "plan"), "T", { after: "X" });
    refusedAndUntouched(after, "T", "waiting");
  });

  test("a task that is claimed already, whoever asks", () => {
    const board = ok(claim(add(empty(), "T", "plan"), "T", "loop-b", LATER));
    refusedAndUntouched(board, "T", "claimed");
    refusedAndUntouched(board, "T", "claimed", { ...GIVE, by: "loop-b" });
  });

  test("a task that has an assignment open already, even with no claim, so never two open for one task", () => {
    const board = { ...add(empty(), "T", "plan"), assignments: [assignmentOf("a1", "T", "in-progress")] };
    const result = giveStep(board, "T", GIVE);
    expect(code(result)).toBe("assignment-open");
    expect("refused" in result && result.refused.reason).toContain("a1");
    refusedAndUntouched(board, "T", "assignment-open");
    refusedAndUntouched({ ...board, assignments: [assignmentOf("a1", "T", "requested")] }, "T", "assignment-open");
  });

  test("an assignment open at another step of the task still counts", () => {
    const board = { ...add(empty(), "T", "build"), assignments: [{ ...assignmentOf("a1", "T", "in-progress"), step: "plan" }] };
    refusedAndUntouched(board, "T", "assignment-open");
  });

  test("assignments that are finished, or open for another task, don't keep it out", () => {
    const finished = { ...add(empty(), "T", "plan"), assignments: [assignmentOf("a1", "T", "completed"), assignmentOf("a2", "T", "failed"), assignmentOf("a3", "T", "cancelled")] };
    expect(code(giveStep(finished, "T", GIVE))).toBe("not refused");
    const another = { ...add(empty(), "T", "plan"), assignments: [assignmentOf("a1", "X", "in-progress")] };
    expect(given(giveStep(another, "T", GIVE)).board.assignments.filter((each) => each.task === "T" && each.fhir.status === "in-progress")).toHaveLength(1);
  });

  test("a claimed task is still refused as claimed, not as having an open assignment", () => {
    const board = given(giveStep(add(empty(), "T", "plan"), "T", GIVE)).board;
    refusedAndUntouched(board, "T", "claimed");
  });

  test("a step that isn't a worker's: a command, or a wait", () => {
    refusedAndUntouched(add(empty(), "T", "check"), "T", "not-worker");
    refusedAndUntouched({ ...add(empty(), "T", "gate"), signals: { T: ["approved"] } }, "T", "not-worker");
  });

  test("a worker step the board skips for this task: another type, or nothing to tick", () => {
    refusedAndUntouched(add(empty(), "T", "note"), "T", "not-worker");
    refusedAndUntouched(add(empty(), "T", "sign"), "T", "not-worker");
    expect(code(giveStep(add(empty(), "T", "note", "memo"), "T", GIVE))).toBe("not refused");
  });

  test("a step whose lock another task's claim holds, until that claim ends", () => {
    const busy = ok(claim(add(add(empty(), "A", "check"), "B", "build"), "A", "loop-b", LATER));
    const result = giveStep(busy, "B", GIVE);
    expect(code(result)).toBe("locked");
    expect("refused" in result && result.refused.reason).toContain("folder");
    refusedAndUntouched(busy, "B", "locked");
    expect(code(giveStep(ok(expireClaims(busy, "2026-03-01T12:00:00Z")), "B", GIVE))).toBe("not refused");
  });

  test("a step with no lock is not kept out by someone else's claim", () => {
    const busy = ok(claim(add(add(empty(), "A", "check"), "B", "plan"), "A", "loop-b", LATER));
    expect(code(giveStep(busy, "B", GIVE))).toBe("not refused");
  });

  test("a time or a claimer that can't be read", () => {
    const board = add(empty(), "T", "plan");
    refusedAndUntouched(board, "T", "invalid", { ...GIVE, atIso: "soon" });
    refusedAndUntouched(board, "T", "invalid", { ...GIVE, untilIso: "later" });
    refusedAndUntouched(board, "T", "invalid", { ...GIVE, by: " " });
  });
});
