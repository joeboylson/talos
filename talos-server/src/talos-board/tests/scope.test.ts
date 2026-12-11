import { describe, expect, test } from "bun:test";
import { claim } from "../claims";
import { DONE } from "../shapes";
import type { Board, Change, Requirement, Task, Workflow } from "../shapes";
import { inScope, nextFor } from "../scope";
import type { Scope } from "../scope";
import { addTask, createBoard, taskOf } from "../tasks";

const WORKFLOW: Workflow = {
  steps: {
    plan: { worker: "read", next: ["build"] },
    build: { worker: "edit", for: ["task", "bug"], lock: "folder", next: ["test"] },
    test: { run: "bun test", for: ["task", "bug"], lock: "folder", next: ["docs"] },
    docs: { worker: "edit", for: ["feature"], next: ["accept"] },
    accept: { worker: "read", ticks: true, next: ["gate"] },
    gate: { wait: "approved", for: ["task", "feature"], next: [DONE] },
  },
  order: ["plan", "build", "test", "docs", "accept", "gate"],
};

const LATER = "2026-03-01T11:00:00Z";
const ok = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused: ${change.refused.code}: ${change.refused.reason}`);
  return change.board;
};
const empty = () => createBoard(WORKFLOW);
const add = (board: Board, id: string, step = "plan", extra: { type?: string; parent?: string; requirements?: Requirement[] } = {}) => {
  const added = ok(addTask(board, { id, title: `title of ${id}`, type: extra.type ?? "task", ...(extra.parent !== undefined && { parent: extra.parent }), ...(extra.requirements && { requirements: extra.requirements }) }));
  return patch(added, id, { step });
};
const patch = (board: Board, id: string, changes: Partial<Task>): Board => ({ ...board, tasks: board.tasks.map((each) => (each.id === id ? { ...each, ...changes } : each)) });
const task = (board: Board, id: string) => taskOf(board, id)!;
const matches = (board: Board, scope: Scope): string[] => board.tasks.filter((each) => inScope(board, each, scope)).map((each) => each.id);
const idsOf = (board: Board, scope: Scope): string[] => nextFor(board, scope).map((each) => each.id);
const one = (board: Board, id: string, scope: Scope = {}) => nextFor(board, scope).find((each) => each.id === id)!;

// A top task with a sub-task and a sub-sub-task, a feature, a bug and a separate task.
const tree = () =>
  [
    (board: Board) => add(board, "A", "plan"),
    (board: Board) => add(board, "A-1", "build", { parent: "A" }),
    (board: Board) => add(board, "A-1-1", "build", { parent: "A-1" }),
    (board: Board) => add(board, "F", "docs", { type: "feature" }),
    (board: Board) => add(board, "B", "build", { type: "bug" }),
    (board: Board) => add(board, "Z", "plan"),
  ].reduce((board, step) => step(board), empty());

describe("inScope", () => {
  test("a scope that names nothing has every task in it", () => {
    expect(matches(tree(), {})).toEqual(["A", "A-1", "A-1-1", "F", "B", "Z"]);
  });

  test("tasks names the tasks, and only them", () => {
    expect(matches(tree(), { tasks: ["A", "Z"] })).toEqual(["A", "Z"]);
  });

  test("with children, the tasks under a named one are in too, at every level", () => {
    expect(matches(tree(), { tasks: ["A"], children: true })).toEqual(["A", "A-1", "A-1-1"]);
    expect(matches(tree(), { tasks: ["A-1"], children: true })).toEqual(["A-1", "A-1-1"]);
  });

  test("children without tasks, or set to false, changes nothing", () => {
    expect(matches(tree(), { children: true })).toHaveLength(6);
    expect(matches(tree(), { tasks: ["A"], children: false })).toEqual(["A"]);
  });

  test("steps keeps the tasks at those steps", () => {
    expect(matches(tree(), { steps: ["build"] })).toEqual(["A-1", "A-1-1", "B"]);
    expect(matches(tree(), { steps: ["plan", "docs"] })).toEqual(["A", "F", "Z"]);
  });

  test("types keeps the tasks of those types", () => {
    expect(matches(tree(), { types: ["bug", "feature"] })).toEqual(["F", "B"]);
  });

  test("every part given has to match", () => {
    expect(matches(tree(), { tasks: ["A"], children: true, steps: ["build"], types: ["task"] })).toEqual(["A-1", "A-1-1"]);
    expect(matches(tree(), { tasks: ["A"], steps: ["build"] })).toEqual([]);
    expect(matches(tree(), { steps: ["build"], types: ["bug"] })).toEqual(["B"]);
  });

  test("an empty list matches nothing", () => {
    expect(matches(tree(), { steps: [] })).toEqual([]);
    expect(matches(tree(), { tasks: [] })).toEqual([]);
  });

  test("a done task is judged by the same rules", () => {
    expect(matches(patch(tree(), "Z", { step: DONE }), { steps: [DONE] })).toEqual(["Z"]);
  });
});

describe("nextFor: which tasks", () => {
  test("lists each open task in scope, in the board's order, with its step", () => {
    expect(nextFor(tree(), {}).map((each) => [each.id, each.step, each.type, each.title])).toEqual([
      ["A", "plan", "task", "title of A"],
      ["A-1", "build", "task", "title of A-1"],
      ["A-1-1", "build", "task", "title of A-1-1"],
      ["F", "docs", "feature", "title of F"],
      ["B", "build", "bug", "title of B"],
      ["Z", "plan", "task", "title of Z"],
    ]);
  });

  test("leaves out tasks that are done", () => {
    expect(idsOf(patch(tree(), "Z", { step: DONE }), {})).not.toContain("Z");
  });

  test("leaves out tasks outside the scope", () => {
    expect(idsOf(tree(), { tasks: ["A"], children: true })).toEqual(["A", "A-1", "A-1-1"]);
    expect(idsOf(tree(), { types: ["bug"] })).toEqual(["B"]);
  });

  test("nothing in scope is an empty list", () => {
    expect(nextFor(tree(), { tasks: ["nope"] })).toEqual([]);
    expect(nextFor(empty(), {})).toEqual([]);
  });

  test("the board is not changed", () => {
    const board = tree();
    const before = JSON.stringify(board);
    nextFor(board, {});
    expect(JSON.stringify(board)).toBe(before);
  });
});

describe("nextFor: how a step is done", () => {
  test("by a worker that reads, or one that edits", () => {
    expect(one(tree(), "Z").how).toEqual({ kind: "worker", can: "read" });
    expect(one(tree(), "B").how).toEqual({ kind: "worker", can: "edit" });
  });

  test("by a command the caller runs", () => {
    expect(one(add(empty(), "T", "test"), "T").how).toEqual({ kind: "run", command: "bun test" });
  });

  test("by a signal the caller sends", () => {
    expect(one(add(empty(), "T", "gate"), "T").how).toEqual({ kind: "wait", signal: "approved" });
  });

  test("not at all, when the step isn't for the task's type: the board skips it", () => {
    expect(one(add(empty(), "T", "docs"), "T").how).toEqual({ kind: "skipped" });
    expect(one(add(empty(), "T", "build", { type: "feature" }), "T").how).toEqual({ kind: "skipped" });
  });

  test("a ticking step with nothing to tick is skipped too", () => {
    expect(one(add(empty(), "T", "accept"), "T").how).toEqual({ kind: "skipped" });
    expect(one(add(empty(), "T", "accept", { requirements: [{ id: "R1", text: "x", owner: "worker" }] }), "T").how).toEqual({ kind: "worker", can: "read" });
  });

  test("a task at a step the workflow doesn't have is unknown", () => {
    expect(one(patch(add(empty(), "T"), "T", { step: "gone" }), "T").how).toEqual({ kind: "unknown" });
  });
});

describe("nextFor: what a task waits for", () => {
  test("a task with nothing in its way waits for nothing", () => {
    expect(one(tree(), "Z").waitingFor).toEqual([]);
  });

  test("an open sub-task, as waits.ts says it", () => {
    expect(one(tree(), "A").waitingFor).toEqual(["sub-task A-1 is not done"]);
  });

  test("an earlier sibling that isn't done, and an after task", () => {
    const siblings = add(add(add(empty(), "P"), "S1", "build", { parent: "P" }), "S2", "build", { parent: "P" });
    expect(one(siblings, "S2").waitingFor).toEqual(["earlier sibling S1 is not done"]);
    expect(one(patch(add(add(empty(), "X"), "T"), "T", { after: "X" }), "T").waitingFor).toEqual(["task X is not done"]);
  });

  test("a signal that hasn't arrived, and then it has", () => {
    const board = add(empty(), "T", "gate");
    expect(one(board, "T").waitingFor).toEqual(["signal approved has not arrived"]);
    expect(one({ ...board, signals: { T: ["approved"] } }, "T").waitingFor).toEqual([]);
  });

  test("a wait step that isn't for the task is skipped, so it waits for no signal", () => {
    const board = add(empty(), "T", "gate", { type: "bug" });
    expect(one(board, "T").how).toEqual({ kind: "skipped" });
    expect(one(board, "T").waitingFor).toEqual([]);
  });

  test("people's requirements that are unticked", () => {
    const board = add(empty(), "T", "accept", { requirements: [{ id: "R1", text: "x", owner: "product" }] });
    expect(one(board, "T").waitingFor).toEqual(["product has not ticked R1"]);
  });

  test("a lock another task's claim holds", () => {
    const board = ok(claim(add(add(empty(), "A", "build"), "B", "test"), "A", "loop-a", LATER));
    expect(one(board, "B").waitingFor).toEqual(["lock folder is held by A"]);
  });

  test("the task holding the lock doesn't wait for it, and a task at another step doesn't either", () => {
    const board = ok(claim(add(add(add(empty(), "A", "build"), "B", "test"), "C", "plan"), "A", "loop-a", LATER));
    expect(one(board, "A").waitingFor).toEqual([]);
    expect(one(board, "C").waitingFor).toEqual([]);
  });

  test("a lock isn't waited for at a step the task skips", () => {
    const board = ok(claim(add(add(empty(), "A", "build"), "B", "test", { type: "feature" }), "A", "loop-a", LATER));
    expect(one(board, "B").waitingFor).toEqual([]);
  });
});

describe("nextFor: scope changed", () => {
  const worker = (id: string): Requirement => ({ id, text: `text of ${id}`, owner: "worker" });
  const ticked = (id: string): Requirement => ({ ...worker(id), tickedBy: "worker", tickedAt: LATER, proof: "done" });

  test("worker requirements still unticked past the ticking step are listed, with the step they were due at", () => {
    const board = add(empty(), "T", "gate", { requirements: [worker("R1"), worker("R2")] });
    expect(one(board, "T").scopeChanged).toBe("scope changed: R1, R2 added after accept");
  });

  test("it is not a wait: the task can still go", () => {
    const board = { ...add(empty(), "T", "gate", { requirements: [worker("R1")] }), signals: { T: ["approved"] } };
    expect(one(board, "T").scopeChanged).toBe("scope changed: R1 added after accept");
    expect(one(board, "T").waitingFor).toEqual([]);
  });

  test("only the unticked ones are named", () => {
    const board = add(empty(), "T", "gate", { requirements: [ticked("R1"), worker("R2")] });
    expect(one(board, "T").scopeChanged).toBe("scope changed: R2 added after accept");
  });

  test("a task at or before the ticking step has no scope change", () => {
    expect(one(add(empty(), "T", "accept", { requirements: [worker("R1")] }), "T").scopeChanged).toBeUndefined();
    expect(one(add(empty(), "T", "plan", { requirements: [worker("R1")] }), "T").scopeChanged).toBeUndefined();
  });

  test("a requirement a person owns is not a scope change for the worker", () => {
    const board = add(empty(), "T", "gate", { requirements: [{ id: "R1", text: "x", owner: "product" }] });
    expect("scopeChanged" in one(board, "T")).toBe(false);
  });

  test("a task with every requirement ticked, or none, has none", () => {
    expect("scopeChanged" in one(add(empty(), "T", "gate", { requirements: [ticked("R1")] }), "T")).toBe(false);
    expect("scopeChanged" in one(add(empty(), "T", "gate"), "T")).toBe(false);
  });

  test("a workflow with no ticking step has none", () => {
    const plain: Workflow = { steps: { a: { worker: "read", next: ["b"] }, b: { worker: "read", next: [DONE] } }, order: ["a", "b"] };
    const board = patch(ok(addTask(createBoard(plain), { id: "T", title: "t", type: "task", requirements: [worker("R1")] })), "T", { step: "b" });
    expect("scopeChanged" in nextFor(board, {})[0]!).toBe(false);
  });
});

describe("nextFor: held and claimed", () => {
  test("a held task is listed, with why", () => {
    const board = patch(add(empty(), "T"), "T", { heldBecause: "plan failed 2 times in a row" });
    expect(one(board, "T").heldBecause).toBe("plan failed 2 times in a row");
  });

  test("a claimed task is listed, with who has it", () => {
    const board = ok(claim(add(empty(), "T"), "T", "loop-a", LATER));
    expect(one(board, "T").claimedBy).toBe("loop-a");
    expect(task(board, "T").claim?.by).toBe("loop-a");
  });

  test("a task that is neither has neither", () => {
    const found = one(add(empty(), "T"), "T");
    expect("heldBecause" in found).toBe(false);
    expect("claimedBy" in found).toBe(false);
  });
});
