import { describe, expect, test } from "bun:test";
import { claim, expireClaims } from "../claims";
import type { FhirTask } from "../fhir";
import { applyReport } from "../report-flow";
import type { ReportFrom, Reported } from "../report-flow";
import { DONE } from "../shapes";
import type { Board, Change, Workflow } from "../shapes";
import { addTask, createBoard, taskOf } from "../tasks";

// build -> review (checks and a decision, spinoffs go to build) -> accept (ticks) -> done.
const WORKFLOW: Workflow = {
  steps: {
    build: { worker: "edit", next: ["review"] },
    review: { worker: "read", proof: ["tests"], spinoff_to: "build", on_fail: "build", next: ["accept", "build"] },
    accept: { worker: "read", ticks: true, next: [DONE] },
  },
  order: ["build", "review", "accept"],
};

const NOW = "2026-03-01T10:00:00Z";
const REPORTED = "2026-03-01T10:10:00Z";
const UNTIL = "2026-03-01T10:20:00Z";

const kept = (id: string, step: string): FhirTask => ({
  resourceType: "Task",
  id,
  status: "in-progress",
  intent: "order",
  businessStatus: { text: step },
  focus: { reference: "Task/T" },
  requester: { display: "board" },
  owner: { display: "agent (review)" },
  authoredOn: NOW,
  executionPeriod: { start: NOW },
});

const ok = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused: ${change.refused.code}: ${change.refused.reason}`);
  return change.board;
};
const withTasks = (): Board =>
  ["T", "U"].reduce(
    (board, id) => ok(addTask(board, { id, title: id, type: "task", requirements: [{ id: "R1", text: "it rises", owner: "worker" }, { id: "R2", text: "it is liked", owner: "product" }] })),
    createBoard(WORKFLOW),
  );
const atStep = (step: string, board = withTasks()): Board => ({ ...board, tasks: board.tasks.map((task) => (task.id === "T" ? { ...task, step } : task)) });

// T is given an assignment at the step it is at, and claimed by loop-a for it.
const given = (board: Board, id = "a1"): Board => {
  const step = taskOf(board, "T")!.step;
  return ok(claim({ ...board, assignments: [...board.assignments, { task: "T", step, fhir: kept(id, step), isAccepted: false }] }, "T", "loop-a", UNTIL, id));
};

const outputs = (...pairs: [string, string][]) => pairs.map(([type, valueString]) => ({ type: { text: type }, valueString }));
const completed = (...pairs: [string, string][]) => ({ status: "completed", output: outputs(...pairs) });
const review = (...more: [string, string][]) => completed(["summary", "reviewed"], ["check", "pass: tests"], ["decision", "pass"], ...more);
const reviewWith = (decision: string, ...more: [string, string][]) => completed(["summary", "reviewed"], ["check", "pass: tests"], ["decision", decision], ...more);
const failed = { status: "failed", statusReason: { text: "tests would not run" }, output: outputs(["summary", "gave up"]) };
// No summary: refused as a report.
const unreadable = completed(["note", "hi"]);

const send = (board: Board, report: unknown, from: Partial<ReportFrom> = {}): Reported => applyReport(board, "T", report, { nowIso: REPORTED, by: "loop-a", ...from });
const taken = (result: Reported) => {
  if ("refused" in result) throw new Error(`refused: ${result.refused.code}: ${result.refused.reason}`);
  return result;
};
const refusedBy = (result: Reported): string => ("refused" in result ? result.refused.code : "not refused");
const task = (board: Board) => taskOf(board, "T")!;
const hasClaim = (board: Board) => "claim" in task(board);

describe("applyReport: a good report", () => {
  test("moves the task on, ends the claim, and starts the count of failed tries again", () => {
    const { board } = taken(send(given(atStep("review")), review()));
    expect(task(board)).toMatchObject({ step: "accept", tries: { review: 0 } });
    expect(hasClaim(board)).toBe(false);
    expect(task(board).history).toHaveLength(1);
    expect(task(board).history[0]).toMatchObject({ step: "review", move: "accept", note: "reviewed", proof: { assignment: "a1" } });
  });

  test("keeps the assignment as the report it came back as, accepted", () => {
    const { board } = taken(send(given(atStep("review")), review()));
    expect(board.assignments).toHaveLength(1);
    expect(board.assignments[0]).toMatchObject({ task: "T", step: "review", isAccepted: true, fhir: { id: "a1", status: "completed", executionPeriod: { start: NOW, end: REPORTED } } });
    expect(board.assignments[0]!.rejectedBecause).toBeUndefined();
  });

  test("a plain note is added to the board's notes, under the task and the one who wrote it", () => {
    const { board } = taken(send(given(atStep("review")), review(["note", "mind the cache"])));
    expect(board.notes).toEqual([{ task: "T", by: "agent (review)", atIso: REPORTED, text: "mind the cache" }]);
  });

  test("the notes already on the board stay, and the new ones come after them", () => {
    const before = { ...given(atStep("review")), notes: [{ task: "T", by: "someone", atIso: NOW, text: "earlier" }] };
    expect(taken(send(before, review(["note", "later"]))).board.notes.map((note) => note.text)).toEqual(["earlier", "later"]);
  });

  test("a spinoff in the report is made, and the task waits for it at its step", () => {
    const { board } = taken(send(given(atStep("review")), review(["note", "spinoff: fix x | it breaks"])));
    expect(task(board).step).toBe("review");
    expect(hasClaim(board)).toBe(false);
    expect(taskOf(board, "T-S1")).toMatchObject({ type: "spinoff", step: "build", parent: "T" });
  });

  test("a good report after a refused one starts the count again", () => {
    const first = send(given(atStep("review")), unreadable);
    expect(task(first.board).tries).toEqual({ review: 1 });
    const { board } = taken(send(given(first.board, "a2"), review()));
    expect(task(board)).toMatchObject({ step: "accept", tries: { review: 0 } });
    expect(task(board).heldBecause).toBeUndefined();
  });

  test("a task with no claim, but one open assignment at its step, can be reported on", () => {
    const board = { ...atStep("review"), assignments: [{ task: "T", step: "review", fhir: kept("a1", "review"), isAccepted: false }] };
    expect(task(taken(send(board, review())).board).step).toBe("accept");
  });

  test("the board it was given is not changed", () => {
    const board = given(atStep("review"));
    const before = JSON.stringify(board);
    send(board, review(["note", "x"]));
    expect(JSON.stringify(board)).toBe(before);
  });
});

describe("applyReport: a report that is refused", () => {
  test("is a failed try: it is counted, the claim ends, and the assignment is cancelled with why", () => {
    const result = send(given(atStep("review")), unreadable);
    expect(refusedBy(result)).toBe("bad-report");
    expect(task(result.board)).toMatchObject({ step: "review", tries: { review: 1 } });
    expect(task(result.board).heldBecause).toBeUndefined();
    expect(hasClaim(result.board)).toBe(false);
    expect(result.board.assignments[0]).toMatchObject({ isAccepted: false, fhir: { status: "cancelled" } });
    expect(result.board.assignments[0]!.rejectedBecause).toContain("summary");
    expect(task(result.board).history).toEqual([]);
  });

  test("twice in a row holds the task, and a held task can't be claimed", () => {
    const first = send(given(atStep("review")), unreadable);
    const second = send(given(first.board, "a2"), unreadable);
    expect(refusedBy(second)).toBe("bad-report");
    expect(task(second.board).heldBecause).toContain("review failed 2 times in a row");
    expect(hasClaim(second.board)).toBe(false);
    expect("refused" in claim(second.board, "T", "loop-a", UNTIL)).toBe(true);
  });

  test("a report the rules refuse counts the same, and none of its notes are kept", () => {
    const result = send(given(atStep("review")), reviewWith("next:nowhere", ["note", "hello"]));
    expect(refusedBy(result)).toBe("bad-move");
    expect(task(result.board)).toMatchObject({ step: "review", tries: { review: 1 } });
    expect(result.board.notes).toEqual([]);
    expect(task(result.board).history).toEqual([]);
    expect(result.board.assignments[0]).toMatchObject({ isAccepted: false, fhir: { status: "cancelled" } });
  });

  test("a finding for a task that isn't on the board is refused and counted", () => {
    const result = send(given(atStep("review")), review(["finding", "ghost: it moved"]));
    expect(refusedBy(result)).toBe("unknown-task");
    expect(task(result.board).tries).toEqual({ review: 1 });
    expect(result.board.notes).toEqual([]);
  });

  test("a machine path is refused and counted", () => {
    const result = send(given(atStep("review")), review(["note", "see /Users/someone/app/a.ts"]));
    expect(refusedBy(result)).toBe("machine-path");
    expect("refused" in result && result.refused.reason).toContain("/Users/someone");
    expect(task(result.board).tries).toEqual({ review: 1 });
    // The answer names the path for the worker to fix; the board doesn't keep it.
    const twice = send(given(result.board, "a2"), review(["note", "see /Users/someone/app/b.ts"]));
    expect(task(twice.board).heldBecause).toContain("it named a path on one machine");
    expect(JSON.stringify(twice.board)).not.toContain("/Users/someone");
  });

  test("the refusal says why", () => {
    const result = send(given(atStep("review")), reviewWith("next:nowhere"));
    expect("refused" in result && result.refused.reason).toContain("nowhere");
  });

  test("the board it was given is not changed", () => {
    const board = given(atStep("review"));
    const before = JSON.stringify(board);
    send(board, unreadable);
    expect(JSON.stringify(board)).toBe(before);
  });
});

describe("applyReport: one hold system", () => {
  test("a failed report that goes to on_fail is one failed try, not two", () => {
    const { board } = taken(send(given(atStep("review")), failed));
    expect(task(board)).toMatchObject({ step: "build", tries: { review: 1 } });
    expect(task(board).heldBecause).toBeUndefined();
    expect(task(board).history[0]).toMatchObject({ step: "review", move: "build", note: "failed: tests would not run" });
  });

  test("a failed report at a step with no on_fail counts, and two hold the task", () => {
    const once = taken(send(given(atStep("build")), failed)).board;
    expect(task(once)).toMatchObject({ step: "build", tries: { build: 1 } });
    expect(task(once).heldBecause).toBeUndefined();
    const twice = taken(send(given(once, "a2"), failed)).board;
    expect(task(twice).heldBecause).toContain("build failed 2 times in a row");
    expect(hasClaim(twice)).toBe(false);
  });

  test("a refused report and then a failed one are two in a row", () => {
    const first = send(given(atStep("review")), unreadable);
    const { board } = taken(send(given(first.board, "a2"), failed));
    expect(task(board).heldBecause).toContain("review failed 2 times in a row");
  });

  test("a failed report and then a refused one are two in a row", () => {
    const once = taken(send(given(atStep("build")), failed)).board;
    const twice = send(given(once, "a2"), unreadable);
    expect(task(twice.board).heldBecause).toContain("build failed 2 times in a row");
  });

  test("a good report between them starts the count again", () => {
    const first = send(given(atStep("review")), unreadable);
    const good = taken(send(given(first.board, "a2"), review())).board;
    const back = { ...good, tasks: good.tasks.map((each) => (each.id === "T" ? { ...each, step: "review" } : each)) };
    const again = send(given(back, "a3"), unreadable);
    expect(task(again.board).tries).toEqual({ review: 1 });
    expect(task(again.board).heldBecause).toBeUndefined();
  });
});

describe("applyReport: kept once", () => {
  test("the report is kept in its assignment, and the visit names only the assignment", () => {
    const board = taken(send(given(atStep("review")), review())).board;
    expect(task(board).history.at(-1)!.proof).toEqual({ assignment: "a1" });
    expect(board.assignments[0]!.fhir.output).toEqual(outputs(["summary", "reviewed"], ["check", "pass: tests"], ["decision", "pass"]));
  });
});

describe("applyReport: questions", () => {
  test("are returned, and not stored anywhere on the board", () => {
    const result = taken(send(given(atStep("review")), review(["note", "question: which database?"], ["note", "mind the cache"])));
    expect(result.questions).toEqual(["which database?"]);
    expect(JSON.stringify(result.board)).not.toContain("which database");
    expect(result.board.notes.map((note) => note.text)).toEqual(["mind the cache"]);
  });

  test("a report with none returns an empty list", () => {
    expect(taken(send(given(atStep("review")), review())).questions).toEqual([]);
  });
});

describe("applyReport: findings", () => {
  test("reach the task they name as a note, and a plain note stays on the task", () => {
    const { board } = taken(send(given(atStep("review")), review(["finding", "U: the cache is shared"], ["note", "mind the cache"])));
    expect(board.notes).toContainEqual({ task: "U", by: "agent (review)", atIso: REPORTED, text: "found by T: the cache is shared" });
    expect(board.notes).toContainEqual({ task: "T", by: "agent (review)", atIso: REPORTED, text: "mind the cache" });
    expect(board.notes).toHaveLength(2);
  });

  test("a finding for the task itself is a note on it", () => {
    const { board } = taken(send(given(atStep("review")), review(["finding", "T: remember this"])));
    expect(board.notes).toEqual([{ task: "T", by: "agent (review)", atIso: REPORTED, text: "found by T: remember this" }]);
  });
});

describe("applyReport: not for this task", () => {
  test("a task that isn't there is refused, and nothing changes", () => {
    const board = given(atStep("review"));
    const result = applyReport(board, "nope", review(), { nowIso: REPORTED, by: "loop-a" });
    expect(refusedBy(result)).toBe("unknown-task");
    expect(result.board).toBe(board);
  });

  test("someone who doesn't hold the claim is refused, and no try is counted", () => {
    const board = given(atStep("review"));
    const result = send(board, review(), { by: "loop-b" });
    expect(refusedBy(result)).toBe("not-claimer");
    expect("refused" in result && result.refused.reason).toContain("loop-a");
    expect(result.board).toEqual(board);
  });

  test("a task with no assignment open is refused, and no try is counted", () => {
    const board = atStep("review");
    const result = send(board, review());
    expect(refusedBy(result)).toBe("no-assignment");
    expect(result.board).toEqual(board);
  });

  test("a claim that names an assignment the board doesn't have is refused", () => {
    const board = ok(claim(atStep("review"), "T", "loop-a", UNTIL, "ghost"));
    const result = send(board, review());
    expect(refusedBy(result)).toBe("no-assignment");
    expect(result.board).toEqual(board);
  });

  test("an assignment that is for another task is refused", () => {
    const board = ok(claim({ ...atStep("review"), assignments: [{ task: "U", step: "review", fhir: kept("a9", "review"), isAccepted: false }] }, "T", "loop-a", UNTIL, "a9"));
    expect(refusedBy(send(board, review()))).toBe("wrong-assignment");
  });

  test("an assignment that is cancelled already is refused, and no try is counted", () => {
    const open = given(atStep("review"));
    const board = { ...open, assignments: open.assignments.map((each) => ({ ...each, fhir: { ...each.fhir, status: "cancelled" as const } })) };
    const result = send(board, review());
    expect(refusedBy(result)).toBe("assignment-closed");
    expect(task(result.board).tries).toEqual({});
  });

  test("a report that comes after the claim ran out is refused, and no try is counted", () => {
    const expired = ok(expireClaims(given(atStep("review")), "2026-03-01T12:00:00Z"));
    const result = send(expired, review());
    expect(refusedBy(result)).toBe("no-assignment");
    expect(task(result.board).tries).toEqual({});
    expect(result.board.assignments[0]!.fhir.status).toBe("cancelled");
  });

  test("a time that can't be read is refused", () => {
    const board = given(atStep("review"));
    const result = send(board, review(), { nowIso: "later" });
    expect(refusedBy(result)).toBe("invalid");
    expect(result.board).toEqual(board);
  });
});
