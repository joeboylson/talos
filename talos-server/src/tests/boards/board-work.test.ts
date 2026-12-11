import { describe, expect, test } from "bun:test";
import { addBoardTask, giveTaskStep, handBackTaskStep, newlyHeld, releaseTask, reportTaskStep, settleBoard, signalTask, summaryOf, tickTask, viewOf, type Work } from "../../board-work";
import { DONE_STEP } from "talos-shared";
import { DONE, createBoard, taskOf, type Board } from "../../talos-board";
import { findRepeatedKeys, readWorkflowYaml } from "../../workflow-yaml";

const WORKFLOW = `
steps:
  write:
    worker: edit
    instructions: Write it.
    next: [check]
  check:
    run: bun test
    on_fail: write
    next: [approve]
  approve:
    wait: go-ahead
    next: [sign-off]
  sign-off:
    worker: read
    ticks: true
    next: [done]
`;

const T0 = "2026-12-10T10:00:00.000Z";
const at = (minutes: number) => new Date(Date.parse(T0) + minutes * 60_000).toISOString();
const MACHINE = "m-1";

const boardOf = <T>(work: Work<T>): Board => {
  if (!work.board) throw new Error(`no board: ${JSON.stringify(work.answer)}`);
  return work.board;
};
const freshBoard = (): Board => {
  const workflow = readWorkflowYaml(WORKFLOW);
  if ("problems" in workflow) throw new Error(workflow.problems.join("; "));
  return createBoard(workflow);
};
const withTask = (requirements: { id: string; text: string; owner: string }[] = []) =>
  boardOf(addBoardTask(freshBoard(), { id: "T1", title: "Fix the login page", type: "task", refs: { folder: "website" }, requirements }, T0));

const finished = (assignment: unknown, outputs: [string, string][]) => ({
  ...(assignment as object),
  status: "completed",
  executionPeriod: { start: T0, end: at(1) },
  output: outputs.map(([text, valueString]) => ({ type: { text }, valueString })),
});

describe("workflow YAML", () => {
  test("a repeated key is refused by name, even one inside a step", () => {
    expect(findRepeatedKeys("steps:\n  a:\n    next: [done]\n    next: [a]\n")).toEqual(["steps: a: next"]);
    expect(readWorkflowYaml("steps:\n  a:\n    worker: read\n    next: [done]\n  a:\n    worker: read\n    next: [done]\n")).toEqual({ problems: ["steps: a appears twice"] });
  });

  test("text in a block, and keys in separate list items, aren't repeats", () => {
    expect(findRepeatedKeys("a:\n  text: |\n    next: x\n    next: y\n  list:\n    - x: 1\n    - x: 2\n")).toEqual([]);
  });

  test("text that isn't YAML is refused, not thrown", () => {
    expect(readWorkflowYaml("steps: [a, b\n")).toMatchObject({ problems: [expect.stringContaining("isn't YAML")] });
  });
});

describe("the board on the server", () => {
  test("a task goes through a worker step, a command step, a wait and a person's tick", () => {
    const start = withTask([{ id: "R1", text: "Joe has seen it", owner: "person" }]);
    const given = giveTaskStep(start, "T1", MACHINE, T0, at(30));
    expect(given.answer).toMatchObject({ ok: { kind: "worker", can: "edit", refs: { folder: "website" } } });
    const assignment = "ok" in given.answer && given.answer.ok.kind === "worker" ? given.answer.ok.assignment : null;
    const written = reportTaskStep(boardOf(given), "T1", MACHINE, { report: finished(assignment, [["summary", "wrote it"]]) }, at(1));
    expect(written.answer).toEqual({ ok: { step: "check", questions: [] } });

    const claimed = giveTaskStep(boardOf(written), "T1", MACHINE, at(2), at(32));
    expect(claimed.answer).toMatchObject({ ok: { kind: "run", command: "bun test" } });
    const checked = reportTaskStep(boardOf(claimed), "T1", MACHINE, { passed: true, output: "3 pass" }, at(3));
    expect(checked.answer).toEqual({ ok: { step: "approve", questions: [] } });

    const waiting = giveTaskStep(boardOf(checked), "T1", MACHINE, at(4), at(34));
    expect(waiting).toEqual({ answer: { ok: { kind: "wait", task: "T1", step: "approve", waitingFor: ["signal go-ahead has not arrived"] } } });
    const signalled = settleBoard(boardOf(signalTask(boardOf(checked), "T1", "go-ahead", "joe", at(5))), at(5));
    expect(taskOf(signalled, "T1")?.step).toBe("sign-off");

    const ticked = settleBoard(boardOf(tickTask(signalled, "T1", { R1: "looked at it" }, "joe", at(6))), at(6));
    expect(taskOf(ticked, "T1")?.requirements[0]?.tickedBy).toBe("person");
  });

  test("a failed command goes to on_fail, and a second failure holds the task until it's released", () => {
    const atCheck = { ...withTask(), tasks: withTask().tasks.map((task) => ({ ...task, step: "check" })) };
    const failOnce = (board: Board, minute: number) => reportTaskStep(boardOf(giveTaskStep(board, "T1", MACHINE, at(minute), at(minute + 30))), "T1", MACHINE, { passed: false, output: "1 fail" }, at(minute + 1));
    const once = boardOf(failOnce(atCheck, 0));
    expect(taskOf(once, "T1")?.step).toBe("write");
    const backAtCheck = { ...once, tasks: once.tasks.map((task) => ({ ...task, step: "check" })) };
    const twice = boardOf(failOnce(backAtCheck, 2));
    expect(taskOf(twice, "T1")?.heldBecause).toContain("check failed 2 times");
    expect(giveTaskStep(twice, "T1", MACHINE, at(5), at(35)).answer).toMatchObject({ refused: { code: "held" } });
    const released = boardOf(releaseTask(twice, "T1", "joe", "the tests were flaky", at(6)));
    expect(taskOf(released, "T1")?.heldBecause).toBeUndefined();
  });

  test("only the machine that claimed a command step reports it", () => {
    const atCheck = { ...withTask(), tasks: withTask().tasks.map((task) => ({ ...task, step: "check" })) };
    const claimed = boardOf(giveTaskStep(atCheck, "T1", MACHINE, T0, at(30)));
    expect(giveTaskStep(claimed, "T1", "m-2", at(1), at(31)).answer).toMatchObject({ refused: { code: "claimed" } });
    expect(reportTaskStep(claimed, "T1", "m-2", { passed: true, output: "" }, at(1))).toEqual({ answer: { refused: { code: "not-claimer", reason: "T1 is claimed by someone else" } } });
  });

  test("a claim that runs out reopens the task for anyone, and its late report is refused", () => {
    const given = giveTaskStep(withTask(), "T1", MACHINE, T0, at(30));
    const assignment = "ok" in given.answer && given.answer.ok.kind === "worker" ? given.answer.ok.assignment : null;
    const later = settleBoard(boardOf(given), at(31));
    expect(taskOf(later, "T1")?.claim).toBeUndefined();
    expect(reportTaskStep(later, "T1", MACHINE, { report: finished(assignment, [["summary", "late"]]) }, at(31)).answer).toMatchObject({ refused: { code: "no-assignment" } });
    expect(giveTaskStep(later, "T1", "m-2", at(32), at(62)).answer).toMatchObject({ ok: { kind: "worker" } });
  });

  test("a command's output with a machine path is refused and counted as a failed try", () => {
    const atCheck = { ...withTask(), tasks: withTask().tasks.map((task) => ({ ...task, step: "check" })) };
    const claimed = boardOf(giveTaskStep(atCheck, "T1", MACHINE, T0, at(30)));
    const reported = reportTaskStep(claimed, "T1", MACHINE, { passed: true, output: "ran in /Users/joe/site" }, at(1));
    expect(reported.answer).toMatchObject({ refused: { code: "machine-path" } });
    expect(taskOf(boardOf(reported), "T1")).toMatchObject({ step: "check", tries: { check: 1 } });
    expect(taskOf(boardOf(reported), "T1")?.claim).toBeUndefined();
  });

  test("a person can't tick what a worker owns", () => {
    const board = withTask([{ id: "R1", text: "tests pass", owner: "worker" }]);
    expect(tickTask(board, "T1", { R1: "yes" }, "joe", T0).answer).toMatchObject({ refused: { code: "not-owner" } });
  });

  test("the view says how each step is done, what each task waits for, and who has it", () => {
    const claimed = boardOf(giveTaskStep(withTask(), "T1", MACHINE, T0, at(30)));
    const view = viewOf("b-1", "site", claimed, { [MACHINE]: "work-mac" });
    expect(view.steps.map((step) => [step.name, step.how])).toEqual([["write", "worker-edit"], ["check", "run"], ["approve", "wait"], ["sign-off", "worker-read"]]);
    expect(view.tasks).toEqual([expect.objectContaining({ id: "T1", step: "write", how: "worker-edit", waitingFor: [], claimedBy: "work-mac" })]);
  });

  test("the view and summary carry what the page shows: a wait's signal, each move, release notes, held and suggestion", () => {
    const claimed = boardOf(giveTaskStep(withTask(), "T1", MACHINE, T0, at(30)));
    const failed = boardOf(reportTaskStep(claimed, "T1", MACHINE, { report: { nonsense: true } }, at(1)));
    const held = boardOf(reportTaskStep(boardOf(giveTaskStep(failed, "T1", MACHINE, at(2), at(32))), "T1", MACHINE, { report: { nonsense: true } }, at(3)));
    expect(summaryOf("b", "site", held)).toMatchObject({ open: 1, held: 1, hasSuggestion: false });
    const released = boardOf(releaseTask(held, "T1", "joe", "fixed the worker", at(4)));
    const view = viewOf("b", "site", released, {});
    expect(view.steps.find((step) => step.name === "approve")?.signal).toBe("go-ahead");
    expect(view.steps.find((step) => step.name === "write")).not.toHaveProperty("signal");
    expect(view.tasks[0]?.notes).toEqual([{ by: "joe", atIso: at(4), text: "fixed the worker" }]);
    expect(view.tasks[0]?.history).toEqual([]);
    expect(summaryOf("b", "site", released)).toMatchObject({ held: 0 });
  });

  test("a machine that can't do its step hands the claim back at once; only a counted one is a try", () => {
    const claimed = boardOf(giveTaskStep(withTask(), "T1", MACHINE, T0, at(30)));
    expect(handBackTaskStep(claimed, "T1", "m-2", { why: "x", countsAsTry: true }, at(1)).answer).toMatchObject({ refused: { code: "not-claimer" } });
    const free = boardOf(handBackTaskStep(claimed, "T1", MACHINE, { why: "no account has room", countsAsTry: false }, at(1)));
    expect(taskOf(free, "T1")?.claim).toBeUndefined();
    expect(taskOf(free, "T1")?.tries).toEqual({});
    expect(giveTaskStep(free, "T1", "m-2", at(2), at(32)).answer).toMatchObject({ ok: { kind: "worker" } });
    const counted = boardOf(handBackTaskStep(claimed, "T1", MACHINE, { why: "the worker didn't start", countsAsTry: true }, at(1)));
    expect(taskOf(counted, "T1")?.claim).toBeUndefined();
    expect(taskOf(counted, "T1")?.tries).toEqual({ write: 1 });
    const again = boardOf(handBackTaskStep(boardOf(giveTaskStep(counted, "T1", MACHINE, at(2), at(32))), "T1", MACHINE, { why: "the worker didn't start", countsAsTry: true }, at(3)));
    expect(taskOf(again, "T1")?.heldBecause).toContain("the worker didn't start");
    expect(handBackTaskStep(again, "T1", MACHINE, { why: "x", countsAsTry: true }, at(4)).answer).toMatchObject({ refused: { code: "not-claimer" } });
  });

  test("a wait past its deadline is held when the board settles, and that's news for the owner", () => {
    const workflow = readWorkflowYaml("steps:\n  approve:\n    wait: go-ahead\n    deadline: 1h\n    next: [done]\n");
    if ("problems" in workflow) throw new Error(workflow.problems.join("; "));
    const added = boardOf(addBoardTask(createBoard(workflow), { id: "T1", title: "Send it", type: "task" }, T0));
    expect(taskOf(settleBoard(added, at(59)), "T1")?.heldBecause).toBeUndefined();
    const late = settleBoard(added, at(61));
    expect(taskOf(late, "T1")).toMatchObject({ step: "approve", heldBecause: "waited at approve past its 1h deadline: signal go-ahead has not arrived" });
    expect(newlyHeld(added, late).map((task) => task.id)).toEqual(["T1"]);
    expect(newlyHeld(late, late)).toEqual([]);
  });

  test("the facts a machine gathered go in the worker's briefing, marked as facts", () => {
    const given = giveTaskStep(withTask(), "T1", MACHINE, T0, at(30), { tests: "3 pass" });
    const briefing = "ok" in given.answer && given.answer.ok.kind === "worker" ? given.answer.ok.briefing : "";
    expect(briefing).toContain("- tests (a fact):\n  3 pass");
  });

  test("the view carries the workflow's setup and facts, for the machine to run", () => {
    const workflow = readWorkflowYaml("setup: make worktree\nfacts:\n  tests: bun test\nsteps:\n  a:\n    worker: read\n    next: [done]\n");
    if ("problems" in workflow) throw new Error(workflow.problems.join("; "));
    expect(viewOf("b", "site", createBoard(workflow), {})).toMatchObject({ setup: "make worktree", facts: { tests: "bun test" } });
    expect(viewOf("b", "site", freshBoard(), {})).not.toHaveProperty("setup");
  });
});

test("the page's done step is talos-board's", () => {
  expect(DONE_STEP).toBe(DONE);
});
