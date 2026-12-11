import { describe, expect, test } from "bun:test";
import { release } from "../holds";
import { applyOutcome, skipStep } from "../moves";
import type { Outcome } from "../moves";
import { DONE } from "../shapes";
import type { Board, Change, Requirement, Task, Visit, Workflow } from "../shapes";
import { addTask, createBoard, taskOf } from "../tasks";
import { waitingFor } from "../waits";

// plan -> build -> test -> review -> accept (ticks) -> docs -> gate (wait) -> ship.
// Build and test are for tasks (not features); docs for tasks and features.
const WORKFLOW: Workflow = {
  steps: {
    plan: { worker: "read", next: ["build", DONE] },
    build: { worker: "edit", for: ["task", "bug", "spinoff", "followup"], next: ["test"] },
    test: { run: "tests", for: ["task", "bug", "spinoff", "followup"], on_fail: "build", next: ["review"] },
    review: { worker: "read", max_passes: 2, spinoff_to: "build", next: ["accept", "build"] },
    accept: { worker: "read", ticks: true, next: ["docs", "review"] },
    docs: { worker: "edit", for: ["task", "feature"], next: ["gate"] },
    gate: { wait: "approved", next: ["ship"] },
    ship: { run: "ship", needs: ["docs"], next: [DONE] },
  },
  order: ["plan", "build", "test", "review", "accept", "docs", "gate", "ship"],
};

const NOW = "2026-03-01T10:00:00Z";
const ok = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused: ${change.refused.code}: ${change.refused.reason}`);
  return change.board;
};
const code = (change: Change): string => ("refused" in change ? change.refused.code : "not refused");
const empty = () => createBoard(WORKFLOW);
const add = (board: Board, id: string, extra: { type?: string; parent?: string; requirements?: Requirement[] } = {}) => ok(addTask(board, { id, title: id, ...extra, type: extra.type ?? "task" }));
const patch = (board: Board, id: string, changes: Partial<Task>): Board => ({ ...board, tasks: board.tasks.map((each) => (each.id === id ? { ...each, ...changes } : each)) });
const at = (board: Board, id: string, step: string) => patch(board, id, { step });
const task = (board: Board, id: string) => taskOf(board, id)!;
const visit = (step: string, move: string, extra: Partial<Visit> = {}): Visit => ({ step, atIso: NOW, move, proof: {}, ...extra });
const req = (id: string, owner: string, ticked = false): Requirement => ({ id, text: id, owner, ...(ticked && { tickedBy: owner, tickedAt: NOW }) });
const out = (move: string, extra: Partial<Outcome> = {}): Outcome => ({ move, proof: {}, by: "worker", atIso: NOW, ...extra });
const apply = (board: Board, id: string, outcome: Outcome) => ok(applyOutcome(board, id, outcome));
const taskAt = (step: string, extra: { type?: string; requirements?: Requirement[] } = {}) => at(add(empty(), "T", extra), "T", step);
const followups = (board: Board) => board.tasks.filter((each) => each.type === "followup");

describe("applyOutcome: which move", () => {
  test("a task that isn't there is refused", () => {
    expect(code(applyOutcome(empty(), "nope", out("build")))).toBe("unknown-task");
  });

  test("a task that is done is refused", () => {
    expect(code(applyOutcome(at(add(empty(), "T"), "T", DONE), "T", out("build")))).toBe("done");
  });

  test("a move on the step's next goes, and the visit is kept", () => {
    const board = apply(add(empty(), "T"), "T", out("build", { note: "planned", proof: { plan: "ok" } }));
    expect(task(board, "T").step).toBe("build");
    expect(task(board, "T").history).toEqual([{ step: "plan", atIso: NOW, move: "build", note: "planned", proof: { plan: "ok" } }]);
  });

  test("a move that isn't on next, the step itself or on_fail is refused", () => {
    expect(code(applyOutcome(add(empty(), "T"), "T", out("ship")))).toBe("bad-move");
  });

  test("staying at the step is allowed (a wait)", () => {
    const board = apply(taskAt("gate"), "T", out("gate", { note: "still waiting" }));
    expect(task(board, "T").step).toBe("gate");
    expect(task(board, "T").history).toHaveLength(1);
  });

  test("on_fail is allowed", () => {
    expect(task(apply(taskAt("test"), "T", out("build", { note: "2 failing" })), "T").step).toBe("build");
  });
});

describe("applyOutcome: done", () => {
  test("done goes at the last step when nothing is open, unticked or unfinished", () => {
    const base = add(add(add(empty(), "T", { type: "bug", requirements: [req("R1", "worker", true)] }), "T-1", { parent: "T" }), "T-2", { parent: "T" });
    const board = apply(at(patch(at(base, "T-1", DONE), "T-2", { step: DONE }), "T", "ship"), "T", out(DONE));
    expect(task(board, "T").step).toBe(DONE);
  });

  test("done is refused while a sub-task isn't done (the task is waiting for it)", () => {
    const board = at(add(add(empty(), "T", { type: "bug" }), "T-1", { parent: "T" }), "T", "ship");
    expect(code(applyOutcome(board, "T", out(DONE)))).toBe("waiting");
  });

  test("done is refused while a requirement isn't ticked", () => {
    const board = taskAt("ship", { type: "bug", requirements: [req("R1", "product")] });
    expect(code(applyOutcome(board, "T", out(DONE)))).toBe("cannot-close");
  });

  test("done is refused when the caller says there is unfinished work", () => {
    const board = taskAt("ship", { type: "bug" });
    expect(code(applyOutcome(board, "T", out(DONE, { unfinished: true })))).toBe("cannot-close");
    expect(task(apply(board, "T", out(DONE, { unfinished: false })), "T").step).toBe(DONE);
  });

  test("a task with nothing under it can close early", () => {
    expect(task(apply(add(empty(), "T"), "T", out(DONE)), "T").step).toBe(DONE);
  });

  test("closing early is refused for a task with requirements, even ticked ones", () => {
    expect(code(applyOutcome(add(empty(), "T", { requirements: [req("R1", "worker", true)] }), "T", out(DONE)))).toBe("cannot-close");
  });

  test("closing early is refused for a task with sub-tasks, even done ones", () => {
    const board = at(add(add(empty(), "T"), "T-1", { parent: "T" }), "T-1", DONE);
    expect(code(applyOutcome(board, "T", out(DONE)))).toBe("cannot-close");
  });
});

describe("applyOutcome: ticking", () => {
  const unticked = () => taskAt("accept", { requirements: [req("R1", "worker"), req("R2", "product")] });

  test("a ticking step keeps the forward move until every requirement is ticked", () => {
    const board = apply(unticked(), "T", out("docs", { ticks: { R1: "src/a.ts:4" } }));
    expect(task(board, "T").step).toBe("accept");
    expect(task(board, "T").history[0]!.move).toBe("accept");
    expect(task(board, "T").requirements[0]).toMatchObject({ tickedBy: "worker", tickedAt: NOW, proof: "src/a.ts:4" });
  });

  test("and goes forward once the last one is ticked", () => {
    const board = taskAt("accept", { requirements: [req("R1", "worker"), req("R2", "product", true)] });
    expect(task(apply(board, "T", out("docs", { ticks: { R1: "src/a.ts:4" } })), "T").step).toBe("docs");
  });

  test("a send-back goes through even with requirements unticked", () => {
    const board = apply(unticked(), "T", out("review"));
    expect(task(board, "T").step).toBe("review");
    expect(task(board, "T").history[0]!.sentBack).toBe(true);
  });

  test("a worker can't tick a requirement product owns", () => {
    expect(code(applyOutcome(unticked(), "T", out("docs", { ticks: { R2: "looks fine" } })))).toBe("not-owner");
  });

  test("the owner ticks its own, with no move", () => {
    const board = apply(unticked(), "T", out("accept", { by: "product", ticks: { R2: "seen" } }));
    expect(task(board, "T").requirements[1]).toMatchObject({ tickedBy: "product", tickedAt: NOW, proof: "seen" });
    expect(task(board, "T").step).toBe("accept");
  });

  test("ticking a requirement the task doesn't have is refused", () => {
    expect(code(applyOutcome(unticked(), "T", out("docs", { ticks: { R9: "x" } })))).toBe("unknown-requirement");
  });
});

describe("applyOutcome: spinoffs", () => {
  const found = [{ title: "fix x", details: "in a.ts" }];

  test("a spinoff starts at spinoff_to, under the task, which waits at its step", () => {
    const board = apply(taskAt("review"), "T", out("accept", { spinoffs: found }));
    expect(task(board, "T").step).toBe("review");
    expect(task(board, "T-S1")).toMatchObject({ type: "spinoff", parent: "T", step: "build", title: "fix x: in a.ts" });
    expect(task(board, "T").history[0]!.spinoffs).toEqual(found);
  });

  test("a spinoff keeps its task's references", () => {
    const board = apply(patch(taskAt("review"), "T", { refs: { folder: "site", email: "inbox/03.txt" } }), "T", out("accept", { spinoffs: found }));
    expect(task(board, "T-S1").refs).toEqual({ folder: "site", email: "inbox/03.txt" });
  });

  test("spinoff ids carry on from the task's sub-tasks", () => {
    const board = apply(at(at(add(add(empty(), "T"), "T-1", { parent: "T" }), "T-1", DONE), "T", "review"), "T", out("accept", { spinoffs: found }));
    expect(task(board, "T-S2").parent).toBe("T");
  });

  test("a step with no spinoff_to refuses spinoffs", () => {
    expect(code(applyOutcome(taskAt("build"), "T", out("test", { spinoffs: found })))).toBe("no-spinoffs");
  });

  test("a spinoff's own spinoffs become follow-ups", () => {
    const board = at(add(add(empty(), "T"), "T-S1", { parent: "T", type: "spinoff" }), "T-S1", "review");
    const after = apply(board, "T-S1", out("accept", { spinoffs: found }));
    expect(task(after, "T-S1").step).toBe("accept");
    expect(after.tasks.some((each) => each.id === "T-S1-S1")).toBe(false);
    expect(task(after, "FU1")).toMatchObject({ type: "followup", after: "T", title: "fix x: in a.ts" });
  });

  test("past max_passes, spinoffs become follow-ups and the task goes on", () => {
    const board = patch(taskAt("review"), "T", { history: [visit("review", "review", { spinoffs: found })] });
    const after = apply(board, "T", out("accept", { spinoffs: [{ title: "late find", details: "c" }] }));
    expect(task(after, "T").step).toBe("accept");
    expect(after.tasks.some((each) => each.type === "spinoff")).toBe(false);
    expect(task(after, "FU1").title).toBe("late find: c");
  });

  test("a send-back to a step that isn't for the task's type becomes a spinoff", () => {
    const board = apply(taskAt("review", { type: "feature" }), "T", out("build", { note: "tests fail", proof: { "test run": "1 failing" } }));
    expect(task(board, "T").step).toBe("review");
    expect(task(board, "T-S1")).toMatchObject({ type: "spinoff", step: "build" });
    expect(task(board, "T-S1").title).toContain("do what review sent back: tests fail");
    expect(task(board, "T-S1").title).toContain("test run: 1 failing");
  });
});

describe("applyOutcome: follow-ups", () => {
  const review = (...ids: string[]) => ids.reduce((board, id) => at(add(board, id), id, "review"), empty());

  test("follow-ups are top-level tasks that wait for the top task of the one that found them", () => {
    const board = at(add(add(empty(), "T"), "T-1", { parent: "T" }), "T-1", "review");
    const after = apply(board, "T-1", out("accept", { followups: [{ title: "crash", details: "x" }, { title: "slow", details: "y" }] }));
    expect(task(after, "FU1")).toMatchObject({ type: "followup", after: "T", step: "plan", refs: { "found by": "T-1", finding: "crash" } });
    expect(task(after, "FU1").parent).toBeUndefined();
    expect(task(after, "FU2").title).toBe("slow: y");
    expect(waitingFor(after, "FU1")).toEqual(["task T is not done"]);
    expect(task(after, "T-1").history[0]!.followups).toHaveLength(2);
  });

  test("a top task's follow-up waits for the task itself", () => {
    expect(task(apply(review("T"), "T", out("accept", { followups: [{ title: "crash", details: "x" }] })), "FU1").after).toBe("T");
  });

  test("a follow-up at the same file:line, or overlapping lines, as an open one is dropped", () => {
    const first = apply(review("T", "U"), "T", out("accept", { followups: [{ title: "crash", details: "todo.ts:538-541" }] }));
    const second = apply(first, "U", out("accept", { followups: [{ title: "another", details: "todo.ts:539 is off by one" }] }));
    expect(followups(second).map((each) => each.id)).toEqual(["FU1"]);
    expect(task(second, "U").history[0]!.followups).toHaveLength(1);
    const elsewhere = apply(first, "U", out("accept", { followups: [{ title: "another", details: "todo.ts:600 is off by one" }] }));
    expect(followups(elsewhere).map((each) => each.id)).toEqual(["FU1", "FU2"]);
  });

  test("a follow-up with the same title as an open one is dropped", () => {
    const first = apply(review("T", "U"), "T", out("accept", { followups: [{ title: "Add help text", details: "one" }] }));
    const second = apply(first, "U", out("accept", { followups: [{ title: " add HELP text", details: "two" }] }));
    expect(followups(second)).toHaveLength(1);
  });

  test("two repeats in one report make one follow-up", () => {
    const after = apply(review("T"), "T", out("accept", { followups: [{ title: "a", details: "x.ts:5" }, { title: "b", details: "x.ts:5" }, { title: "c", details: "y.ts:5" }] }));
    expect(followups(after).map((each) => each.title)).toEqual(["a: x.ts:5", "c: y.ts:5"]);
  });

  test("a follow-up that is done doesn't count as a repeat", () => {
    const first = apply(review("T", "U"), "T", out("accept", { followups: [{ title: "crash", details: "todo.ts:538" }] }));
    const second = apply(at(first, "FU1", DONE), "U", out("accept", { followups: [{ title: "crash", details: "todo.ts:538" }] }));
    expect(followups(second).map((each) => each.id)).toEqual(["FU1", "FU2"]);
  });
});

describe("applyOutcome: going back, and what the board adds", () => {
  test("a requirement added after the ticking step sends the task back to it", () => {
    const board = { ...taskAt("gate", { requirements: [req("R1", "worker")] }), signals: { T: ["approved"] } };
    const after = apply(board, "T", out("ship"));
    expect(task(after, "T").step).toBe("accept");
    expect(task(after, "T").history[0]).toMatchObject({ move: "accept", sentBack: true });
    expect(task(after, "T").history[0]!.note).toContain("scope changed: R1 added after accept");
  });

  test("and it can't be done while it is late", () => {
    const board = taskAt("ship", { type: "bug", requirements: [req("R1", "worker")] });
    expect(task(apply(board, "T", out(DONE)), "T").step).toBe("accept");
  });

  test("a step that needs another goes back to it when that hasn't been done", () => {
    const after = apply(taskAt("ship"), "T", out(DONE));
    expect(task(after, "T").step).toBe("docs");
    expect(task(after, "T").history[0]!.note).toBe("board sent it back: ship needs docs first");
  });

  test("a needed step that was done, or doesn't apply to the task, doesn't hold it", () => {
    const done = patch(taskAt("ship"), "T", { history: [visit("docs", "gate")] });
    expect(task(apply(done, "T", out(DONE)), "T").step).toBe(DONE);
    expect(task(apply(taskAt("ship", { type: "bug" }), "T", out(DONE)), "T").step).toBe(DONE);
  });

  test("a move other than the step's first next is marked as a send-back", () => {
    const board = apply(taskAt("review"), "T", out("build"));
    expect(task(board, "T").history[0]!.sentBack).toBe(true);
  });

  test("going forward, staying and closing early aren't send-backs", () => {
    const sentBack = (board: Board) => task(board, "T").history[0]!.sentBack;
    expect(sentBack(apply(taskAt("review"), "T", out("accept")))).toBeUndefined();
    expect(sentBack(apply(taskAt("gate"), "T", out("gate")))).toBeUndefined();
    expect(sentBack(apply(taskAt("plan"), "T", out(DONE)))).toBeUndefined();
  });

  test("a path from someone's machine in what is posted is refused", () => {
    expect(code(applyOutcome(add(empty(), "T"), "T", out("build", { note: "see /Users/someone/work/a.ts" })))).toBe("machine-path");
    expect(code(applyOutcome(add(empty(), "T"), "T", out("build", { followups: [{ title: "x", details: "~/notes.txt" }] })))).toBe("machine-path");
  });
});

describe("applyOutcome: tries", () => {
  test("a failed run is counted", () => {
    expect(task(apply(taskAt("test"), "T", out("build")), "T").tries).toEqual({ test: 1 });
  });

  test("two failed runs in a row hold the task", () => {
    const board = apply(patch(taskAt("test"), "T", { tries: { test: 1 } }), "T", out("build"));
    expect(task(board, "T").heldBecause).toContain("test failed 2 times in a row");
  });

  test("a good move starts the count again", () => {
    const board = apply(patch(taskAt("test"), "T", { tries: { test: 1 } }), "T", out("review"));
    expect(task(board, "T").tries).toEqual({ test: 0 });
  });

  test("a failed outcome counts as a failed try at a step with no on_fail, and the task stays", () => {
    const board = apply(taskAt("build"), "T", out("build", { failed: true, note: "failed: no access" }));
    expect(task(board, "T").step).toBe("build");
    expect(task(board, "T").tries).toEqual({ build: 1 });
  });

  test("two failed outcomes in a row hold the task at a step with no on_fail", () => {
    const board = apply(patch(taskAt("build"), "T", { tries: { build: 1 } }), "T", out("build", { failed: true, note: "failed: still no access" }));
    expect(task(board, "T").heldBecause).toContain("build failed 2 times in a row");
  });

  test("a failed outcome at a step with on_fail counts once, and goes to on_fail", () => {
    const board = apply(taskAt("test"), "T", out("build", { failed: true }));
    expect(task(board, "T").step).toBe("build");
    expect(task(board, "T").tries).toEqual({ test: 1 });
  });

  test("an outcome that isn't marked failed and stays put counts nothing, even at a step with no on_fail", () => {
    const board = apply(taskAt("build"), "T", out("build", { note: "still working" }));
    expect(task(board, "T").tries).toEqual({});
  });

  test("staying at a step counts nothing", () => {
    const board = apply(patch(taskAt("gate"), "T", { tries: { gate: 1 } }), "T", out("gate"));
    expect(task(board, "T").tries).toEqual({ gate: 1 });
  });
});

describe("applyOutcome: held and waiting", () => {
  test("an outcome for a held task is refused, and the board is untouched", () => {
    const board = patch(taskAt("build"), "T", { heldBecause: "build failed 2 times in a row" });
    const change = applyOutcome(board, "T", out("test"));
    expect(code(change)).toBe("held");
    expect("refused" in change && change.refused.reason).toContain("build failed 2 times in a row");
  });

  test("once released, the task takes outcomes again", () => {
    const held = patch(taskAt("build"), "T", { heldBecause: "x" });
    expect(task(apply(ok(release(held, "T", "joe", "fixed it", NOW)), "T", out("test")), "T").step).toBe("test");
  });

  test("an outcome for a task waiting on an open sub-task is refused", () => {
    const board = at(add(add(empty(), "T"), "T-1", { parent: "T" }), "T", "build");
    expect(code(applyOutcome(board, "T", out("test")))).toBe("waiting");
  });

  test("an outcome for a task waiting on an earlier sibling, or an after task, is refused", () => {
    const siblings = at(add(add(add(empty(), "P"), "A", { parent: "P" }), "B", { parent: "P" }), "B", "build");
    expect(code(applyOutcome(siblings, "B", out("test")))).toBe("waiting");
    const after = patch(add(add(empty(), "X"), "T"), "T", { after: "X" });
    expect(code(applyOutcome(after, "T", out("build")))).toBe("waiting");
  });

  test("staying at a wait step is allowed while its signal hasn't arrived, moving on is not", () => {
    expect(task(apply(taskAt("gate"), "T", out("gate", { note: "still waiting" })), "T").step).toBe("gate");
    expect(code(applyOutcome(taskAt("gate"), "T", out("ship")))).toBe("waiting");
  });

  test("moving on from a wait step goes once its signal has arrived", () => {
    // ship needs docs, which this task has done; without that visit the board would send it back there
    const board = { ...patch(taskAt("gate"), "T", { history: [visit("docs", "gate")] }), signals: { T: ["approved"] } };
    expect(task(apply(board, "T", out("ship")), "T").step).toBe("ship");
  });

  test("a signal is used up: moving on clears it, and one sent before the task reached its wait doesn't count", () => {
    const passed = apply({ ...patch(taskAt("gate"), "T", { history: [visit("docs", "gate")] }), signals: { T: ["approved", "other"] } }, "T", out("ship"));
    expect(passed.signals).toEqual({ T: ["other"] });
    const early = { ...taskAt("docs"), signals: { T: ["approved"] } };
    const arrived = apply(early, "T", out("gate"));
    expect(waitingFor(arrived, "T")).toEqual(["signal approved has not arrived"]);
  });

  test("staying at a wait step is no way past another wait", () => {
    const board = at(add(add(empty(), "T"), "T-1", { parent: "T" }), "T", "gate");
    expect(code(applyOutcome(board, "T", out("gate")))).toBe("waiting");
  });

  test("a worker has nothing to do while only people's requirements are unticked", () => {
    const board = taskAt("accept", { requirements: [req("R1", "worker", true), req("R2", "product")] });
    expect(code(applyOutcome(board, "T", out("docs")))).toBe("waiting");
    expect(code(applyOutcome(board, "T", out("accept")))).toBe("waiting");
  });

  test("the person it waits for can tick, and the task goes on", () => {
    const board = taskAt("accept", { requirements: [req("R1", "worker", true), req("R2", "product")] });
    const after = apply(board, "T", out("accept", { by: "product", ticks: { R2: "seen" } }));
    expect(task(after, "T").requirements[1]).toMatchObject({ tickedBy: "product", proof: "seen" });
    expect(waitingFor(after, "T")).toEqual([]);
  });

  test("a person who isn't the one it waits for is refused", () => {
    const board = taskAt("accept", { requirements: [req("R1", "worker", true), req("R2", "product")] });
    expect(code(applyOutcome(board, "T", out("accept", { by: "legal", note: "hello" })))).toBe("waiting");
  });
});

describe("applyOutcome: two people's requirements, nobody for the worker", () => {
  const twoPeople = () => taskAt("accept", { requirements: [req("R1", "recruiter"), req("R2", "hiring-manager")] });

  test("the first person's tick is taken, though the other still blocks", () => {
    const board = apply(twoPeople(), "T", out("accept", { by: "recruiter", ticks: { R1: "references checked" } }));
    expect(task(board, "T").requirements[0]).toMatchObject({ tickedBy: "recruiter", tickedAt: NOW, proof: "references checked" });
    expect(task(board, "T").requirements[1]!.tickedBy).toBeUndefined();
  });

  test("a person's tick is an answer: asking for the forward move too leaves the task where it is", () => {
    const board = apply(twoPeople(), "T", out("docs", { by: "recruiter", ticks: { R1: "references checked" } }));
    expect(task(board, "T").step).toBe("accept");
    expect(task(board, "T").tries).toEqual({});
  });

  test("the task keeps waiting for the other person, and for nobody else", () => {
    const board = apply(twoPeople(), "T", out("accept", { by: "recruiter", ticks: { R1: "ok" } }));
    expect(waitingFor(board, "T")).toEqual(["hiring-manager has not ticked R2"]);
  });

  test("the other person's tick is taken in turn, and then the task can go", () => {
    const first = apply(twoPeople(), "T", out("accept", { by: "recruiter", ticks: { R1: "ok" } }));
    const second = apply(first, "T", out("accept", { by: "hiring-manager", ticks: { R2: "ok" } }));
    expect(waitingFor(second, "T")).toEqual([]);
    expect(task(apply(second, "T", out("docs")), "T").step).toBe("docs");
  });

  test("the last person's tick with the forward move goes on", () => {
    const first = apply(twoPeople(), "T", out("accept", { by: "recruiter", ticks: { R1: "ok" } }));
    expect(task(apply(first, "T", out("docs", { by: "hiring-manager", ticks: { R2: "ok" } })), "T").step).toBe("docs");
  });

  test("a worker's outcome, or a third person's, is still refused while both are unticked", () => {
    expect(code(applyOutcome(twoPeople(), "T", out("accept")))).toBe("waiting");
    expect(code(applyOutcome(twoPeople(), "T", out("accept", { by: "legal", note: "hello" })))).toBe("waiting");
  });

  test("a person who has ticked theirs already can't say more while the other is unticked", () => {
    const first = apply(twoPeople(), "T", out("accept", { by: "recruiter", ticks: { R1: "ok" } }));
    expect(code(applyOutcome(first, "T", out("accept", { by: "recruiter", note: "again" })))).toBe("waiting");
  });

  test("a person's tick is still refused for what keeps the task waiting for other reasons, or when it is held", () => {
    const withChild = at(add(twoPeople(), "T-1", { parent: "T" }), "T-1", "plan");
    expect(code(applyOutcome(withChild, "T", out("accept", { by: "recruiter", ticks: { R1: "ok" } })))).toBe("waiting");
    const held = patch(twoPeople(), "T", { heldBecause: "x" });
    expect(code(applyOutcome(held, "T", out("accept", { by: "recruiter", ticks: { R1: "ok" } })))).toBe("held");
  });

  test("a person can't tick what the other owns, even now", () => {
    expect(code(applyOutcome(twoPeople(), "T", out("accept", { by: "recruiter", ticks: { R2: "ok" } })))).toBe("not-owner");
  });
});

describe("skipStep", () => {
  test("a step that isn't for the task's type moves it to the first next, with no try counted", () => {
    const board = skipStep(patch(taskAt("build", { type: "feature" }), "T", { tries: { build: 1 } }), "T", NOW);
    expect(task(ok(board), "T").step).toBe("test");
    expect(task(ok(board), "T").tries).toEqual({ build: 1 });
    expect(task(ok(board), "T").history).toEqual([{ step: "build", atIso: NOW, move: "test", proof: {}, note: "skipped: build is for task, bug, spinoff, followup" }]);
  });

  test("a ticking step for a task with nothing to tick is skipped", () => {
    const board = ok(skipStep(taskAt("accept"), "T", NOW));
    expect(task(board, "T").step).toBe("docs");
    expect(task(board, "T").history[0]!.note).toBe("skipped: accept has nothing to tick");
  });

  test("a step that is for the task isn't skipped", () => {
    expect(code(skipStep(taskAt("build"), "T", NOW))).toBe("applies");
    expect(code(skipStep(taskAt("accept", { requirements: [req("R1", "worker")] }), "T", NOW))).toBe("applies");
  });

  test("a task that isn't there, or is done, is refused", () => {
    expect(code(skipStep(empty(), "nope", NOW))).toBe("unknown-task");
    expect(code(skipStep(at(add(empty(), "T"), "T", DONE), "T", NOW))).toBe("done");
  });
});
