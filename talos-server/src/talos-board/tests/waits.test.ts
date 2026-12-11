import { describe, expect, test } from "bun:test";
import { DONE } from "../shapes";
import type { Board, Change, Requirement, Task, Visit, Workflow } from "../shapes";
import { addTask, createBoard } from "../tasks";
import { lateRequirements, waitingFor, waitingForBesidesPeople } from "../waits";

const WORKFLOW: Workflow = {
  steps: {
    plan: { worker: "read", next: ["build"] },
    build: { worker: "edit", next: ["check"] },
    check: { worker: "read", ticks: true, next: ["gate"] },
    gate: { wait: "approved", next: ["ship"] },
    ship: { worker: "edit", next: [DONE] },
  },
  order: ["plan", "build", "check", "gate", "ship"],
};

const ok = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused: ${change.refused.reason}`);
  return change.board;
};
const add = (board: Board, id: string, extra: { parent?: string; requirements?: Requirement[] } = {}) => ok(addTask(board, { id, title: id, type: "task", ...extra }));
const patch = (board: Board, id: string, changes: Partial<Task>): Board => ({ ...board, tasks: board.tasks.map((task) => (task.id === id ? { ...task, ...changes } : task)) });
const visit = (step: string): Visit => ({ step, atIso: "2026-03-01T10:00:00Z", move: "next", proof: {} });
const req = (id: string, owner: string, ticked = false): Requirement => ({ id, text: id, owner, ...(ticked && { tickedBy: owner, tickedAt: "2026-03-01T10:00:00Z" }) });
const empty = () => createBoard(WORKFLOW);

describe("waitingFor", () => {
  test("a task with nothing in its way can go", () => {
    expect(waitingFor(add(empty(), "a"), "a")).toEqual([]);
  });

  test("an unknown task, or a done one, waits for nothing", () => {
    expect(waitingFor(empty(), "nope")).toEqual([]);
    expect(waitingFor(patch(add(empty(), "a"), "a", { step: DONE }), "a")).toEqual([]);
  });

  test("waits for open sub-tasks, and goes when they are done", () => {
    const board = add(add(add(empty(), "top"), "top-1", { parent: "top" }), "top-2", { parent: "top" });
    expect(waitingFor(board, "top")).toEqual(["sub-task top-1 is not done", "sub-task top-2 is not done"]);
    const oneDone = patch(board, "top-1", { step: DONE });
    expect(waitingFor(oneDone, "top")).toEqual(["sub-task top-2 is not done"]);
    expect(waitingFor(patch(oneDone, "top-2", { step: DONE }), "top")).toEqual([]);
  });

  test("a sub-task waits for the earlier siblings that aren't done", () => {
    const board = add(add(add(add(empty(), "top"), "s1", { parent: "top" }), "s2", { parent: "top" }), "s3", { parent: "top" });
    expect(waitingFor(board, "s1")).toEqual([]);
    expect(waitingFor(board, "s3")).toEqual(["earlier sibling s1 is not done", "earlier sibling s2 is not done"]);
    expect(waitingFor(patch(board, "s1", { step: DONE }), "s3")).toEqual(["earlier sibling s2 is not done"]);
  });

  test("the sibling order only holds before the task's first visit", () => {
    const board = add(add(add(empty(), "top"), "s1", { parent: "top" }), "s2", { parent: "top" });
    expect(waitingFor(board, "s2")).toHaveLength(1);
    expect(waitingFor(patch(board, "s2", { history: [visit("plan")] }), "s2")).toEqual([]);
  });

  test("waits for the task it comes after", () => {
    const board = patch(add(add(empty(), "a"), "b"), "b", { after: "a" });
    expect(waitingFor(board, "b")).toEqual(["task a is not done"]);
    expect(waitingFor(patch(board, "a", { step: DONE }), "b")).toEqual([]);
  });

  test("at a wait step, waits until its signal has arrived for this task", () => {
    const board = patch(add(add(empty(), "a"), "b"), "a", { step: "gate" });
    expect(waitingFor(board, "a")).toEqual(["signal approved has not arrived"]);
    expect(waitingFor({ ...board, signals: { b: ["approved"] } }, "a")).toEqual(["signal approved has not arrived"]);
    expect(waitingFor({ ...board, signals: { a: ["other"] } }, "a")).toEqual(["signal approved has not arrived"]);
    expect(waitingFor({ ...board, signals: { a: ["other", "approved"] } }, "a")).toEqual([]);
  });

  test("a wait step that isn't for the task's type is skipped, so no signal is waited for", () => {
    const forFeatures: Workflow = { ...WORKFLOW, steps: { ...WORKFLOW.steps, gate: { wait: "approved", for: ["feature"], next: ["ship"] } } };
    const board = patch(ok(addTask(createBoard(forFeatures), { id: "a", title: "a", type: "task" })), "a", { step: "gate" });
    expect(waitingFor(board, "a")).toEqual([]);
    expect(waitingFor(patch(board, "a", { type: "feature" }), "a")).toEqual(["signal approved has not arrived"]);
  });

  test("at a ticking step, waits when only people's requirements are unticked", () => {
    const board = patch(add(empty(), "a", { requirements: [req("R1", "worker", true), req("R2", "product"), req("R3", "person")] }), "a", { step: "check" });
    expect(waitingFor(board, "a")).toEqual(["product has not ticked R2", "person has not ticked R3"]);
  });

  test("at a ticking step, a worker's unticked requirement means the worker can go", () => {
    const board = patch(add(empty(), "a", { requirements: [req("R1", "worker"), req("R2", "product")] }), "a", { step: "check" });
    expect(waitingFor(board, "a")).toEqual([]);
  });

  test("at a ticking step with everything ticked, the task can go", () => {
    const board = patch(add(empty(), "a", { requirements: [req("R1", "worker", true), req("R2", "product", true)] }), "a", { step: "check" });
    expect(waitingFor(board, "a")).toEqual([]);
  });

  test("people's unticked requirements don't hold a task at a step that doesn't tick", () => {
    const board = patch(add(empty(), "a", { requirements: [req("R1", "product")] }), "a", { step: "build" });
    expect(waitingFor(board, "a")).toEqual([]);
  });

  test("says every reason at once", () => {
    const board = patch(add(add(add(empty(), "a"), "b"), "c", { parent: "b" }), "b", { after: "a" });
    expect(waitingFor(board, "b")).toEqual(["sub-task c is not done", "task a is not done"]);
  });

  test("a task that can go: children done, siblings done, after done, signal in, people ticked", () => {
    const base = add(add(add(add(add(empty(), "a"), "top"), "s1", { parent: "top" }), "s2", { parent: "top", requirements: [req("R1", "product", true)] }), "kid", { parent: "s2" });
    const board = { ...patch(patch(patch(patch(base, "a", { step: DONE }), "s1", { step: DONE }), "kid", { step: DONE }), "s2", { after: "a", step: "gate" }), signals: { s2: ["approved"] } };
    expect(waitingFor(board, "s2")).toEqual([]);
  });
});

describe("waitingForBesidesPeople", () => {
  test("leaves out what people have yet to tick, and keeps every other reason", () => {
    const board = patch(add(add(empty(), "a", { requirements: [req("R1", "recruiter"), req("R2", "hiring-manager")] }), "a-1", { parent: "a" }), "a", { step: "check" });
    expect(waitingFor(board, "a")).toEqual(["sub-task a-1 is not done", "recruiter has not ticked R1", "hiring-manager has not ticked R2"]);
    expect(waitingForBesidesPeople(board, "a")).toEqual(["sub-task a-1 is not done"]);
  });

  test("a task only people hold up has nothing else to wait for; an unknown or done one has none", () => {
    const board = patch(add(empty(), "a", { requirements: [req("R1", "recruiter"), req("R2", "hiring-manager")] }), "a", { step: "check" });
    expect(waitingForBesidesPeople(board, "a")).toEqual([]);
    expect(waitingForBesidesPeople(board, "nope")).toEqual([]);
    expect(waitingForBesidesPeople(patch(board, "a", { step: DONE }), "a")).toEqual([]);
  });
});

describe("lateRequirements", () => {
  const withReqs = (step: string) => patch(add(empty(), "a", { requirements: [req("R1", "worker"), req("R2", "worker", true), req("R3", "product")] }), "a", { step });

  test("a worker's unticked requirement is late once the task is past the ticking step", () => {
    expect(lateRequirements(withReqs("gate"), "a").map((r) => r.id)).toEqual(["R1"]);
    expect(lateRequirements(withReqs("ship"), "a").map((r) => r.id)).toEqual(["R1"]);
  });

  test("a task that is done has none late, even with an unticked worker requirement", () => {
    expect(lateRequirements(withReqs(DONE), "a")).toEqual([]);
  });

  test("none are late before or at the ticking step", () => {
    expect(lateRequirements(withReqs("plan"), "a")).toEqual([]);
    expect(lateRequirements(withReqs("check"), "a")).toEqual([]);
  });

  test("only worker requirements count, not people's", () => {
    const board = patch(add(empty(), "a", { requirements: [req("R3", "product")] }), "a", { step: "ship" });
    expect(lateRequirements(board, "a")).toEqual([]);
  });

  test("a workflow without a ticking step has none late; an unknown task has none", () => {
    const plain = createBoard({ steps: { one: { worker: "read", next: [DONE] } }, order: ["one"] });
    const board = patch(add(plain, "x", { requirements: [req("R1", "worker")] }), "x", { step: DONE });
    expect(lateRequirements(board, "x")).toEqual([]);
    expect(lateRequirements(empty(), "nope")).toEqual([]);
  });
});
