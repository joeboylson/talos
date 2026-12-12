import { describe, expect, test } from "bun:test";
import { addBoardTask, giveTaskStep, handBackTaskStep, newlyHeld, releaseTask, reportTaskStep, settleBoard, signalTask, summaryOf, tickTask, viewOf, type Work } from "../../board-work";
import { BOARD_LIMITS, DONE_STEP, EFFORT_LEVELS, WORKER_OWNER, FULL_MODEL_ID, MODEL_ALIASES } from "talos-shared";
import { DONE, EFFORT_LEVELS as BOARD_EFFORT_LEVELS, type Owner, FULL_MODEL_ID as BOARD_FULL_MODEL_ID, MODEL_ALIASES as BOARD_MODEL_ALIASES, applyOutcome, createBoard, taskOf, type Board } from "../../talos-board";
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

  test("a key with spaces before its colon is still found", () => {
    expect(findRepeatedKeys("steps:\n  a b  : 1\n  a b: 2\n")).toEqual(["steps: a b"]);
  });

  test("a long line of spaces is scanned in linear time", () => {
    const startedMs = performance.now();
    findRepeatedKeys(`a${" ".repeat(BOARD_LIMITS.maxWorkflowBytes)}b`);
    expect(performance.now() - startedMs).toBeLessThan(50);
  });

  test("aliases that fill a small workflow out to a huge one are refused", () => {
    const anchored = `steps:\n  a:\n    run: &s "${"x".repeat(15_000)}"\n    proof: [${Array(4000).fill("*s").join(",")}]\n    next: [done]\n`;
    expect(readWorkflowYaml(anchored)).toMatchObject({ problems: [expect.stringContaining("aliases")] });
    expect(readWorkflowYaml("steps:\n  a:\n    run: &s tests\n    proof: [*s]\n    next: [done]\n")).not.toHaveProperty("problems");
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

  test("a person ticks only at a step that ticks, and not while a machine has its claim", () => {
    const board = withTask([{ id: "R0", text: "tests pass", owner: "worker" }, { id: "R1", text: "Joe has seen it", owner: "person" }]);
    expect(tickTask(board, "T1", { R1: "yes" }, "joe", T0).answer).toMatchObject({ refused: { code: "not-ticking" } });
    const atSignOff = { ...board, tasks: board.tasks.map((task) => ({ ...task, step: "sign-off" })) };
    const claimed = boardOf(giveTaskStep(atSignOff, "T1", MACHINE, T0, at(30)));
    expect(tickTask(claimed, "T1", { R1: "yes" }, "joe", at(1)).answer).toMatchObject({ refused: { code: "claimed" } });
    expect(taskOf(boardOf(tickTask(atSignOff, "T1", { R1: "yes" }, "joe", at(1))), "T1")?.requirements[1]?.tickedBy).toBe("person");
  });

  test("an outcome that ends a claim cancels its assignment, so a late report isn't taken", () => {
    const given = giveTaskStep(withTask(), "T1", MACHINE, T0, at(30));
    const assignment = "ok" in given.answer && given.answer.ok.kind === "worker" ? given.answer.ok.assignment : null;
    const moved = applyOutcome(boardOf(given), "T1", { move: "check", proof: {}, by: "worker", atIso: at(1) });
    if ("refused" in moved) throw new Error(moved.refused.reason);
    expect(moved.board.assignments.map((each) => each.fhir.status)).toEqual(["cancelled"]);
    const back = { ...moved.board, tasks: moved.board.tasks.map((task) => ({ ...task, step: "write" })) };
    expect(reportTaskStep(back, "T1", MACHINE, { report: finished(assignment, [["summary", "late"]]) }, at(2)).answer).toMatchObject({ refused: { code: "no-assignment" } });
  });

  test("a go-ahead is used up: a task sent back through the wait waits for a new one", () => {
    const start = withTask([{ id: "R1", text: "Joe has seen it", owner: "person" }]);
    const atApprove = { ...start, tasks: start.tasks.map((task) => ({ ...task, step: "approve" })) };
    const passed = settleBoard(boardOf(signalTask(atApprove, "T1", "go-ahead", "joe", T0)), T0);
    expect(taskOf(passed, "T1")?.step).toBe("sign-off");
    const sentBack = settleBoard({ ...passed, tasks: passed.tasks.map((task) => ({ ...task, step: "check" })) }, at(1));
    const checked = reportTaskStep(boardOf(giveTaskStep(sentBack, "T1", MACHINE, at(1), at(31))), "T1", MACHINE, { passed: true, output: "" }, at(2));
    const waiting = settleBoard(boardOf(checked), at(2));
    expect(taskOf(waiting, "T1")?.step).toBe("approve");
    expect(giveTaskStep(waiting, "T1", MACHINE, at(3), at(33)).answer).toMatchObject({ ok: { kind: "wait", waitingFor: ["signal go-ahead has not arrived"] } });
  });

  test("a refused machine path isn't kept on the board, in a hold or a hand-back", () => {
    const atCheck = { ...withTask(), tasks: withTask().tasks.map((task) => ({ ...task, step: "check" })) };
    const failWith = (board: Board, minute: number, output: string) => boardOf(reportTaskStep(boardOf(giveTaskStep(board, "T1", MACHINE, at(minute), at(minute + 30))), "T1", MACHINE, { passed: true, output }, at(minute + 1)));
    const twice = failWith(failWith(atCheck, 0, "ran in /Users/joe/site"), 2, "ran in /home/joe/site");
    expect(taskOf(twice, "T1")?.heldBecause).toContain("it named a path on one machine");
    expect(JSON.stringify(twice)).not.toMatch(/\/Users\/joe|\/home\/joe/);
    const released = boardOf(releaseTask(twice, "T1", "joe", "fixed", at(5)));
    const claimed = boardOf(giveTaskStep(released, "T1", MACHINE, at(6), at(36)));
    const handedBack = boardOf(handBackTaskStep(claimed, "T1", MACHINE, { why: "no bun in /Users/joe/bin", countsAsTry: true }, at(7)));
    const again = boardOf(handBackTaskStep(boardOf(giveTaskStep(handedBack, "T1", MACHINE, at(8), at(38))), "T1", MACHINE, { why: "still none", countsAsTry: true }, at(9)));
    expect(JSON.stringify(again)).not.toContain("/Users/joe");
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

// talos-board has the worker owner only as a type, so the check is the typecheck:
// it fails once "worker" is no longer one of the board's own owners.
test("the worker owner is talos-board's", () => {
  const boardWorkerOwner: Extract<Owner, typeof WORKER_OWNER> = WORKER_OWNER;
  expect(boardWorkerOwner).toBe("worker");
});

test("a step's model and effort are checked against the same lists as talos workers start's", () => {
  expect(BOARD_MODEL_ALIASES).toEqual(MODEL_ALIASES);
  expect(BOARD_EFFORT_LEVELS).toEqual(EFFORT_LEVELS);
  expect(BOARD_FULL_MODEL_ID.source).toBe(FULL_MODEL_ID.source);
});
