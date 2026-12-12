import { describe, expect, test } from "bun:test";
import { addTask, ancestorsOf, appliesTo, childrenOf, createBoard, taskOf, type NewTask } from "../tasks";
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
const add = (board: Board, id: string, more: Partial<NewTask> = {}) => ok(addTask(board, { id, title: `Task ${id}`, type: "task", ...more }));
const empty = () => createBoard(WORKFLOW);

describe("createBoard", () => {
  test("starts with nothing on it, and the workflow", () => {
    expect(empty()).toEqual({ workflow: WORKFLOW, tasks: [], assignments: [], notes: [], signals: {}, suggestions: { rejected: [], accepted: [] } });
  });
});

describe("addTask", () => {
  test("a task starts at the workflow's first step, with nothing tried or done", () => {
    const board = add(empty(), "t1", { refs: { ticket: "A-1" }, requirements: [{ id: "R1", text: "It rises", owner: "worker" }] });
    expect(board.tasks).toEqual([{ id: "t1", title: "Task t1", type: "task", refs: { ticket: "A-1" }, requirements: [{ id: "R1", text: "It rises", owner: "worker" }], step: "plan", tries: {}, history: [] }]);
  });

  test("adding gives a new board and leaves the old one alone", () => {
    const before = empty();
    add(before, "t1");
    expect(before.tasks).toEqual([]);
  });

  test("an id is used once", () => {
    expect(refusal(addTask(add(empty(), "t1"), { id: "t1", title: "Again", type: "task" }))).toBe("duplicate-id");
  });

  test("ids and titles are checked", () => {
    for (const id of ["", "has space", "a/b", "x".repeat(101), "__proto__", "constructor", "prototype"]) expect(refusal(addTask(empty(), { id, title: "T", type: "task" }))).toBe("invalid");
    expect(refusal(addTask(empty(), { id: "t1", title: "  ", type: "task" }))).toBe("invalid");
    expect(refusal(addTask(empty(), { id: "t1", title: "T", type: "" }))).toBe("invalid");
  });

  test("requirement ids are used once in a task", () => {
    const twice = [{ id: "R1", text: "a", owner: "worker" }, { id: "R1", text: "b", owner: "person" }];
    expect(refusal(addTask(empty(), { id: "t1", title: "T", type: "task", requirements: twice }))).toBe("invalid");
  });

  test("a sub-task needs a parent that is there", () => {
    expect(refusal(addTask(empty(), { id: "t2", title: "T", type: "task", parent: "t1" }))).toBe("unknown-parent");
    expect(add(add(empty(), "t1"), "t2", { parent: "t1" }).tasks[1]!.parent).toBe("t1");
  });

  test("sub-tasks go three levels down and no further", () => {
    const board = add(add(add(add(empty(), "t0"), "t1", { parent: "t0" }), "t2", { parent: "t1" }), "t3", { parent: "t2" });
    expect(ancestorsOf(board, "t3").map((task) => task.id)).toEqual(["t2", "t1", "t0"]);
    expect(refusal(addTask(board, { id: "t4", title: "T", type: "task", parent: "t3" }))).toBe("too-deep");
  });

  test("a workflow with no steps can't start a task", () => {
    expect(refusal(addTask(createBoard({ steps: {}, order: [] }), { id: "t1", title: "T", type: "task" }))).toBe("no-steps");
  });
});

describe("appliesTo", () => {
  const bug = taskOf(add(empty(), "t1", { type: "bug" }), "t1")!;
  const ticking = taskOf(add(empty(), "t2", { requirements: [{ id: "R1", text: "a", owner: "worker" }] }), "t2")!;

  test("a step with no `for` is for every type", () => {
    expect(appliesTo({ worker: "read", next: ["done"] }, bug)).toBe(true);
  });

  test("a step is for the types it names, and no others", () => {
    expect(appliesTo({ worker: "read", for: ["bug", "task"], next: ["done"] }, bug)).toBe(true);
    expect(appliesTo({ worker: "read", for: ["feature"], next: ["done"] }, bug)).toBe(false);
  });

  test("a ticking step is for a task that has something to tick", () => {
    expect(appliesTo({ worker: "read", ticks: true, next: ["done"] }, bug)).toBe(false);
    expect(appliesTo({ worker: "read", ticks: true, next: ["done"] }, ticking)).toBe(true);
  });
});

describe("looking tasks up", () => {
  const board = add(add(add(add(empty(), "top"), "a", { parent: "top" }), "b", { parent: "top" }), "a1", { parent: "a" });

  test("taskOf finds a task or says there is none", () => {
    expect(taskOf(board, "a")?.title).toBe("Task a");
    expect(taskOf(board, "nope")).toBeUndefined();
  });

  test("childrenOf is the direct sub-tasks, in the order they were added", () => {
    expect(childrenOf(board, "top").map((task) => task.id)).toEqual(["a", "b"]);
    expect(childrenOf(board, "b")).toEqual([]);
  });

  test("ancestorsOf is the parent first, up to the top, and empty for a top task or an unknown id", () => {
    expect(ancestorsOf(board, "a1").map((task) => task.id)).toEqual(["a", "top"]);
    expect(ancestorsOf(board, "top")).toEqual([]);
    expect(ancestorsOf(board, "nope")).toEqual([]);
  });
});
