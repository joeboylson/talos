import { describe, expect, test } from "bun:test";
import { countTry, holdOverdue, isHeld, release } from "../holds";
import { signal } from "../signals";
import { addTask, createBoard, taskOf } from "../tasks";
import type { Board, Change, Workflow } from "../shapes";

const WORKFLOW: Workflow = {
  steps: { plan: { worker: "read", next: ["build"] }, build: { worker: "edit", next: ["done"] } },
  order: ["plan", "build"],
};

const ok = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused: ${change.refused.reason}`);
  return change.board;
};
const refusal = (change: Change) => ("refused" in change ? change.refused.code : "not refused");
const start = () => ok(addTask(createBoard(WORKFLOW), { id: "t1", title: "T", type: "task" }));
const task = (board: Board) => taskOf(board, "t1")!;
const tries = (board: Board, results: [string, boolean][]) => results.reduce((now, [step, good]) => ok(countTry(now, "t1", step, good)), board);

describe("countTry", () => {
  test("one failure counts but doesn't hold", () => {
    const board = tries(start(), [["plan", false]]);
    expect(task(board).tries).toEqual({ plan: 1 });
    expect(isHeld(task(board))).toBe(false);
  });

  test("two failures in a row at a step hold the task, and say which step", () => {
    const board = tries(start(), [["plan", false], ["plan", false]]);
    expect(isHeld(task(board))).toBe(true);
    expect(task(board).heldBecause).toContain("plan failed 2 times in a row");
  });

  test("what the last failure said goes in the reason, kept short", () => {
    const board = ok(countTry(tries(start(), [["plan", false]]), "t1", "plan", false, "x".repeat(1000)));
    expect(task(board).heldBecause).toContain("the last said: xxx");
    expect(task(board).heldBecause!.length).toBeLessThanOrEqual(300);
  });

  test("a good try starts the count again", () => {
    const board = tries(start(), [["plan", false], ["plan", true], ["plan", false]]);
    expect(task(board).tries).toEqual({ plan: 1 });
    expect(isHeld(task(board))).toBe(false);
  });

  test("steps are counted apart", () => {
    const board = tries(start(), [["plan", false], ["build", false], ["plan", false]]);
    expect(task(board).tries).toEqual({ plan: 2, build: 1 });
    expect(task(board).heldBecause).toContain("plan");
  });

  test("a held task keeps its first reason", () => {
    const held = tries(start(), [["plan", false], ["plan", false]]);
    const first = task(held).heldBecause;
    expect(task(tries(held, [["build", false], ["build", false]])).heldBecause).toBe(first);
  });

  test("counting gives a new board and leaves the old one alone", () => {
    const before = start();
    tries(before, [["plan", false]]);
    expect(task(before).tries).toEqual({});
  });

  test("an unknown task or step is refused", () => {
    expect(refusal(countTry(start(), "nope", "plan", true))).toBe("unknown-task");
    expect(refusal(countTry(start(), "t1", "nope", true))).toBe("unknown-step");
  });
});

describe("release", () => {
  const held = () => tries(start(), [["plan", false], ["plan", false], ["build", false]]);

  const AT = "2026-03-01T10:00:00Z";

  test("clears the hold and starts every count again", () => {
    const board = ok(release(held(), "t1", "joe", "fixed the cause", AT));
    expect(isHeld(task(board))).toBe(false);
    expect(task(board).heldBecause).toBeUndefined();
    expect(task(board).tries).toEqual({});
  });

  test("records who released it, why and when as a note on the task", () => {
    const board = ok(release(held(), "t1", "joe", "fixed the cause", AT));
    expect(board.notes).toEqual([{ task: "t1", by: "joe", atIso: AT, text: "fixed the cause" }]);
  });

  test("keeps the notes already there", () => {
    const before = ok(release(held(), "t1", "joe", "first", AT));
    const again = tries(before, [["plan", false], ["plan", false]]);
    expect(ok(release(again, "t1", "ann", "second", AT)).notes.map((note) => note.text)).toEqual(["first", "second"]);
  });

  test("after a release, it takes two new failures to hold again", () => {
    const released = ok(release(held(), "t1", "joe", "fixed", AT));
    expect(isHeld(task(tries(released, [["plan", false]])))).toBe(false);
    expect(isHeld(task(tries(released, [["plan", false], ["plan", false]])))).toBe(true);
  });

  test("a task that isn't held, or isn't there, is refused", () => {
    expect(refusal(release(start(), "t1", "joe", "why", AT))).toBe("not-held");
    expect(refusal(release(held(), "nope", "joe", "why", AT))).toBe("unknown-task");
  });

  test("it says who, why and when", () => {
    expect(refusal(release(held(), "t1", "", "why", AT))).toBe("invalid");
    expect(refusal(release(held(), "t1", "joe", "  ", AT))).toBe("invalid");
    expect(refusal(release(held(), "t1", "joe", "why", ""))).toBe("invalid");
  });

  test("a refused release leaves the board alone", () => {
    const before = held();
    release(before, "t1", "", "why", AT);
    expect(isHeld(task(before))).toBe(true);
    expect(before.notes).toEqual([]);
  });
});

describe("holdOverdue", () => {
  const WAITING: Workflow = {
    steps: { approve: { wait: "go-ahead", deadline: "2h", next: ["send"] }, send: { worker: "read", next: ["done"] } },
    order: ["approve", "send"],
  };
  const T0 = "2026-12-10T10:00:00.000Z";
  const hoursLater = (hours: number) => new Date(Date.parse(T0) + hours * 3_600_000).toISOString();
  const waiting = () => ok(addTask(createBoard(WAITING), { id: "t1", title: "T", type: "task", atIso: T0 }));

  test("a task that waited past the deadline is held, saying what it waits for", () => {
    expect(isHeld(task(holdOverdue(waiting(), hoursLater(1))))).toBe(false);
    const late = holdOverdue(waiting(), hoursLater(3));
    expect(task(late).heldBecause).toBe("waited at approve past its 2h deadline: signal go-ahead has not arrived");
  });

  test("it never approves: the task stays at its step, and the signal isn't sent", () => {
    const late = holdOverdue(waiting(), hoursLater(3));
    expect(task(late).step).toBe("approve");
    expect(late.signals).toEqual({});
  });

  test("a wait whose signal has arrived isn't held", () => {
    const signalled = ok(signal(waiting(), "t1", "go-ahead", { by: "joe", atIso: hoursLater(1) }));
    expect(isHeld(task(holdOverdue(signalled, hoursLater(3))))).toBe(false);
  });

  test("release starts the clock again", () => {
    const released = ok(release(holdOverdue(waiting(), hoursLater(3)), "t1", "joe", "still deciding", hoursLater(3)));
    expect(isHeld(task(holdOverdue(released, hoursLater(4))))).toBe(false);
    expect(isHeld(task(holdOverdue(released, hoursLater(6))))).toBe(true);
  });

  test("a step with no deadline, or a task with no known start, is never held", () => {
    const noDeadline: Workflow = { ...WAITING, steps: { ...WAITING.steps, approve: { wait: "go-ahead", next: ["send"] } } };
    expect(isHeld(task(holdOverdue(ok(addTask(createBoard(noDeadline), { id: "t1", title: "T", type: "task", atIso: T0 })), hoursLater(99))))).toBe(false);
    expect(isHeld(task(holdOverdue(ok(addTask(createBoard(WAITING), { id: "t1", title: "T", type: "task" })), hoursLater(99))))).toBe(false);
  });
});
