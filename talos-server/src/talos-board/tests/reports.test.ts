import { describe, expect, test } from "bun:test";
import type { FhirTask } from "../fhir";
import { ASSIGNMENT_LIMITS as LIMITS } from "../limits";
import { applyOutcome } from "../moves";
import { readReport } from "../reports";
import type { Read } from "../reports";
import { DONE } from "../shapes";
import type { Board, Change, Workflow } from "../shapes";
import { addTask, createBoard, taskOf } from "../tasks";

// build -> review (checks and a decision, spinoffs go to build) -> accept (ticks) -> done; test is a run.
const WORKFLOW: Workflow = {
  steps: {
    build: { worker: "edit", next: ["review"] },
    review: { worker: "read", proof: ["tests"], spinoff_to: "build", on_fail: "build", next: ["accept", "build"] },
    accept: { worker: "read", ticks: true, next: [DONE] },
    test: { run: "tests", next: ["review"] },
  },
  order: ["build", "review", "accept", "test"],
};

const NOW = "2026-03-01T10:00:00Z";
const LATER = "2026-03-01T10:20:00Z";
const KEPT: FhirTask = {
  resourceType: "Task",
  id: "a1",
  status: "in-progress",
  intent: "order",
  businessStatus: { text: "review" },
  focus: { reference: "Task/T" },
  requester: { display: "board" },
  owner: { display: "agent (review)" },
  authoredOn: NOW,
  executionPeriod: { start: NOW },
};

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
const outputs = (...pairs: [string, string][]) => pairs.map(([type, valueString]) => ({ type: { text: type }, valueString }));
const completed = (...pairs: [string, string][]) => ({ status: "completed", output: outputs(...pairs) });
// What a review has to say to be accepted: one summary, a check and a decision.
const review = (...more: [string, string][]) => completed(["summary", "reviewed"], ["check", "pass: tests"], ["decision", "pass"], ...more);
const reviewWith = (decision: string, ...more: [string, string][]) => completed(["summary", "reviewed"], ["check", "pass: tests"], ["decision", decision], ...more);

const read = (board: Board, sent: unknown): Read => readReport(board, "T", sent, KEPT, LATER);
const got = (result: Read) => {
  if ("refused" in result) throw new Error(`refused: ${result.refused.code}: ${result.refused.reason}`);
  return result;
};
const code = (result: Read) => ("refused" in result ? result.refused.code : "not refused");
const reason = (result: Read) => ("refused" in result ? result.refused.reason : "not refused");

describe("readReport: the move", () => {
  test("a pass decision goes to the step's first next, with the summary as the note and the outputs as proof", () => {
    const { outcome } = got(read(atStep("review"), review()));
    expect(outcome).toEqual({ move: "accept", note: "reviewed", proof: { assignment: "a1", "summary 1": "reviewed", "check 2": "pass: tests", "decision 3": "pass" }, assignment: "a1", by: "worker", atIso: LATER });
  });

  test("next:<step> goes to that step, and so does the old send-back:<step>", () => {
    expect(got(read(atStep("review"), reviewWith("next:build"))).outcome.move).toBe("build");
    expect(got(read(atStep("review"), reviewWith("send-back:build"))).outcome.move).toBe("build");
  });

  test("a step with one way on needs no decision", () => {
    expect(got(read(atStep("build"), completed(["summary", "built it"]))).outcome.move).toBe("review");
  });

  test("a decision that isn't pass or next:<step> is refused", () => {
    expect(code(read(atStep("review"), reviewWith("maybe")))).toBe("bad-report");
    expect(code(read(atStep("review"), reviewWith("pass", ["decision", "next:build"])))).toBe("bad-report");
  });

  test("whether the move is allowed is left to applyOutcome", () => {
    const { outcome } = got(read(atStep("review"), reviewWith("next:nowhere")));
    expect(outcome.move).toBe("nowhere");
    expect("refused" in applyOutcome(atStep("review"), "T", outcome)).toBe(true);
  });

  test("a failed report goes to on_fail, saying why, and stays where there is none", () => {
    const failed = { status: "failed", statusReason: { text: "tests would not run" }, output: outputs(["summary", "gave up"]) };
    expect(got(read(atStep("review"), failed)).outcome).toMatchObject({ move: "build", note: "failed: tests would not run" });
    expect(got(read(atStep("build"), failed)).outcome.move).toBe("build");
  });

  test("a failed report is marked failed, and a completed one isn't", () => {
    const failed = { status: "failed", statusReason: { text: "tests would not run" }, output: outputs(["summary", "gave up"]) };
    expect(got(read(atStep("build"), failed)).outcome.failed).toBe(true);
    expect(got(read(atStep("review"), failed)).outcome.failed).toBe(true);
    expect(got(read(atStep("build"), completed(["summary", "built"]))).outcome.failed).toBeUndefined();
  });

  test("a failed report applied at a step with no on_fail is a failed try toward a hold", () => {
    const failed = { status: "failed", statusReason: { text: "tests would not run" }, output: outputs(["summary", "gave up"]) };
    const once = ok(applyOutcome(atStep("build"), "T", got(read(atStep("build"), failed)).outcome));
    expect(taskOf(once, "T")!.tries).toEqual({ build: 1 });
    const twice = ok(applyOutcome(once, "T", got(read(once, failed)).outcome));
    expect(taskOf(twice, "T")!.heldBecause).toContain("build failed 2 times in a row");
  });

  test("a failed report with no reason is refused", () => {
    expect(code(read(atStep("build"), { status: "failed", output: outputs(["summary", "gave up"]) }))).toBe("bad-report");
  });
});

describe("readReport: spinoffs, follow-ups and questions", () => {
  test("spinoff: and followup: notes become spinoffs and follow-ups, and aren't kept as notes", () => {
    const result = got(read(atStep("review"), review(["note", "spinoff: fix x | it breaks in a.ts"], ["note", "followup: tidy y | later"], ["note", "mind the cache"])));
    expect(result.outcome.spinoffs).toEqual([{ title: "fix x", details: "it breaks in a.ts" }]);
    expect(result.outcome.followups).toEqual([{ title: "tidy y", details: "later" }]);
    expect(result.notes.map((note) => note.text)).toEqual(["mind the cache"]);
  });

  test("a spinoff with only a title has it for details too, and a | in the details stays", () => {
    const result = got(read(atStep("review"), review(["note", "Spinoff: fix x"], ["note", "followup: y | a | b"])));
    expect(result.outcome.spinoffs).toEqual([{ title: "fix x", details: "fix x" }]);
    expect(result.outcome.followups).toEqual([{ title: "y", details: "a | b" }]);
  });

  test("a spinoff or follow-up with no title is refused", () => {
    expect(code(read(atStep("review"), review(["note", "spinoff: | details"])))).toBe("bad-report");
    expect(code(read(atStep("review"), review(["note", "followup:"])))).toBe("bad-report");
  });

  test("a report with none has neither", () => {
    const { outcome } = got(read(atStep("review"), review()));
    expect(outcome.spinoffs).toBeUndefined();
    expect(outcome.followups).toBeUndefined();
  });

  test("questions are returned on their own and never stored", () => {
    const result = got(read(atStep("review"), review(["note", "question: which database?"], ["note", "Question:   and the port?"])));
    expect(result.questions).toEqual(["which database?", "and the port?"]);
    expect(JSON.stringify(result.report)).not.toContain("question");
    expect(JSON.stringify(result.outcome)).not.toContain("database");
    expect(result.notes).toEqual([]);
  });

  test("questions are held to a count, a length and the path check", () => {
    const asking = (count: number, text = "which port?") => Array.from({ length: count }, (): [string, string] => ["note", `question: ${text}`]);
    expect(got(read(atStep("review"), review(...asking(LIMITS.maxQuestions)))).questions).toHaveLength(LIMITS.maxQuestions);
    expect(code(read(atStep("review"), review(...asking(LIMITS.maxQuestions + 1))))).toBe("bad-report");
    expect(code(read(atStep("review"), review(...asking(1, "?".repeat(LIMITS.maxTextLength + 1)))))).toBe("bad-report");
    expect(code(read(atStep("review"), review(...asking(1, "see /Users/joe/.ssh/id_rsa"))))).toBe("machine-path");
  });

  test("spinoffs applied by the board keep the task at its step", () => {
    const board = atStep("review");
    const { outcome } = got(read(board, review(["note", "spinoff: fix x | in a.ts"])));
    const after = ok(applyOutcome(board, "T", outcome));
    expect(taskOf(after, "T")!.step).toBe("review");
    expect(taskOf(after, "T-S1")).toMatchObject({ type: "spinoff", step: "build" });
  });
});

describe("readReport: ticks", () => {
  test("on a ticking step, pass: <requirement id> <proof> checks tick the requirement", () => {
    const { outcome } = got(read(atStep("accept"), completed(["summary", "accepted"], ["check", "pass: R1 src/a.ts:4 rises"])));
    expect(outcome.ticks).toEqual({ R1: "src/a.ts:4 rises" });
  });

  test("a check with no proof after the id is the proof", () => {
    expect(got(read(atStep("accept"), completed(["summary", "accepted"], ["check", "pass: R1"]))).outcome.ticks).toEqual({ R1: "pass: R1" });
  });

  test("only an id the task has ticks, and R1 isn't R10", () => {
    const checks: [string, string][] = [["check", "pass: R9 nope"], ["check", "pass: R10 nope"], ["check", "pass: R1x nope"], ["check", "fail: R1 broken"], ["check", "skipped: R1 not run"]];
    expect(got(read(atStep("accept"), completed(["summary", "accepted"], ...checks))).outcome.ticks).toBeUndefined();
  });

  test("a check can tick any requirement the task has; applyOutcome says whose it is", () => {
    const board = atStep("accept");
    const { outcome } = got(read(board, completed(["summary", "accepted"], ["check", "pass: R2 liked"])));
    expect(outcome.ticks).toEqual({ R2: "liked" });
    expect("refused" in applyOutcome(board, "T", outcome)).toBe(true);
  });

  test("on a step that doesn't tick, the same check is only a check", () => {
    const { outcome } = got(read(atStep("review"), review(["check", "pass: R1 src/a.ts:4"])));
    expect(outcome.ticks).toBeUndefined();
    expect(Object.values(outcome.proof)).toContain("pass: R1 src/a.ts:4");
  });

  test("ticks applied by the board", () => {
    const board = atStep("accept");
    const { outcome } = got(read(board, completed(["summary", "accepted"], ["check", "pass: R1 src/a.ts:4"])));
    expect(taskOf(ok(applyOutcome(board, "T", outcome)), "T")!.requirements[0]).toMatchObject({ tickedBy: "worker", tickedAt: LATER, proof: "src/a.ts:4" });
  });
});

describe("readReport: what the board fills in", () => {
  test("ids, requester, owner, times and status text come from the assignment kept, not the worker", () => {
    const sent = {
      ...review(),
      resourceType: "Basket",
      id: "someone-else",
      intent: "plan",
      focus: { reference: "Task/U" },
      businessStatus: { text: "accept" },
      requester: { display: "me" },
      owner: { display: "you" },
      authoredOn: "2000-01-01T00:00:00Z",
      executionPeriod: { start: "2000-01-01T00:00:00Z", end: "2000-01-02T00:00:00Z" },
    };
    expect(got(read(atStep("review"), sent)).report).toMatchObject({
      resourceType: "Task",
      id: "a1",
      intent: "order",
      focus: { reference: "Task/T" },
      businessStatus: { text: "review" },
      requester: { display: "board" },
      owner: { display: "agent (review)" },
      authoredOn: NOW,
      executionPeriod: { start: NOW, end: LATER },
      status: "completed",
    });
  });

  test("a report that only has a status and outputs is enough", () => {
    expect(code(read(atStep("review"), review()))).toBe("not refused");
  });

  test("plain notes stay on the task, by whoever owns the assignment", () => {
    const { notes } = got(read(atStep("review"), review(["note", "mind the cache"])));
    expect(notes).toEqual([{ task: "T", by: "agent (review)", atIso: LATER, text: "mind the cache" }]);
  });

  test("a finding reaches the task it names as a note, and is proof here too", () => {
    const result = got(read(atStep("review"), review(["finding", "U: it uses the old api"])));
    expect(result.notes).toEqual([{ task: "U", by: "agent (review)", atIso: LATER, text: "found by T: it uses the old api" }]);
    expect(Object.values(result.outcome.proof)).toContain("U: it uses the old api");
  });

  test("a finding for a task that isn't on the board is refused", () => {
    expect(code(read(atStep("review"), review(["finding", "Z: it uses the old api"])))).toBe("unknown-task");
  });
});

describe("readReport: machine paths", () => {
  test("a path from someone's machine in any output is refused", () => {
    for (const [type, text] of [["summary", "changed /Users/someone/work/a.ts"], ["file", "~/work/a.ts"], ["check", "pass: tests in C:\\work\\a"], ["note", "see /home/me/notes"]] as [string, string][]) {
      const sent = completed(["summary", "reviewed"], ["check", "pass: tests"], ["decision", "pass"], [type, text]);
      expect(code(read(atStep("review"), sent))).toBe("machine-path");
    }
  });

  test("and in the reason a failed report gives", () => {
    expect(code(read(atStep("build"), { status: "failed", statusReason: { text: "no access to /Users/me/x" }, output: outputs(["summary", "gave up"]) }))).toBe("machine-path");
  });

  test("a path in a spinoff is refused", () => {
    expect(code(read(atStep("review"), review(["note", "spinoff: fix | in /Users/me/a.ts"])))).toBe("machine-path");
  });

  test("a path cut in two by the length limit is still found", () => {
    expect(code(read(atStep("review"), review(["note", `${"a".repeat(290)} /Users/someone/work/a.ts`])))).toBe("machine-path");
  });

  test("a project path and a web address are fine", () => {
    expect(code(read(atStep("review"), review(["file", "src/a.ts"], ["note", "see https://example.com/home/a"])))).toBe("not refused");
  });
});

describe("readReport: lengths", () => {
  test("a note over 300 characters is split into notes of at most 300", () => {
    const result = got(read(atStep("review"), review(["note", "x".repeat(700)])));
    expect(result.notes.map((note) => note.text.length)).toEqual([300, 300, 100]);
    expect(result.report.output!.filter((output) => output.type.text === "note").map((output) => output.valueString.length)).toEqual([300, 300, 100]);
  });

  test("any other output over 300 characters is refused", () => {
    expect(code(read(atStep("review"), completed(["summary", "s".repeat(301)], ["check", "pass: tests"], ["decision", "pass"])))).toBe("bad-report");
    expect(code(read(atStep("review"), review(["file", "f".repeat(301)])))).toBe("bad-report");
    expect(code(read(atStep("review"), review(["finding", `U: ${"f".repeat(300)}`])))).toBe("bad-report");
  });

  test("so is a spinoff or follow-up over 300 characters, which can't be split", () => {
    expect(code(read(atStep("review"), review(["note", `spinoff: fix | ${"d".repeat(300)}`])))).toBe("bad-report");
  });

  test("a failed report's reason over 300 characters is refused", () => {
    expect(code(read(atStep("build"), { status: "failed", statusReason: { text: "r".repeat(301) }, output: outputs(["summary", "gave up"]) }))).toBe("bad-report");
  });

  test("the whole report is held to its size", () => {
    const files = Array.from({ length: 15 }, (_, index): [string, string] => ["file", `${"f".repeat(290)}${index}`]);
    expect(reason(read(atStep("review"), review(...files)))).toContain("at most 4000 bytes");
  });
});

describe("readReport: refused", () => {
  test("a report that isn't a FHIR Task", () => {
    for (const sent of [null, "done", 7, [], { output: "x" }]) expect(code(read(atStep("review"), sent))).toBe("bad-report");
  });

  test("a report that is missing what the step needs says what", () => {
    expect(reason(read(atStep("review"), completed(["summary", "reviewed"], ["decision", "pass"])))).toContain("at least one check");
    expect(reason(read(atStep("review"), completed(["summary", "reviewed"], ["check", "pass: tests"])))).toContain("one decision");
    expect(reason(read(atStep("build"), completed(["file", "a.ts"])))).toContain("one summary");
  });

  test("a status that isn't completed or failed", () => {
    expect(code(read(atStep("build"), { status: "in-progress", output: outputs(["summary", "x"]) }))).toBe("bad-report");
  });

  test("a task that isn't there, or a step no worker does", () => {
    expect(code(readReport(withTasks(), "nope", review(), KEPT, LATER))).toBe("unknown-task");
    expect(code(read(atStep("test"), review()))).toBe("no-worker");
  });

  test("the board is not changed", () => {
    const board = atStep("review");
    const before = JSON.stringify(board);
    read(board, review(["note", "spinoff: a | b"]));
    expect(JSON.stringify(board)).toBe(before);
  });
});
