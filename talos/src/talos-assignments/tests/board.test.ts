import { describe, expect, test } from "bun:test";
import {
  ASSIGNMENT_LIMITS,
  REPORT_FORMAT,
  acceptReport,
  addNote,
  addTask,
  assign,
  briefingFor,
  cancelAssignment,
  createBoard,
  holdTask,
  moveTask,
  readBoard,
  readPipeline,
  rejectReport,
  releaseTask,
  reportAssignment,
  startAssignment,
  whatsNext,
  type Board,
  type Change,
  type FhirTask,
  type Pipeline,
} from "../index";

const AT = "2026-12-01T10:00:00.000Z";
const LATER = "2026-12-01T10:05:00.000Z";
const step = (name: string, status: string, more: object = {}) => ({ name, status, needs: `what ${name} needs`, rules: `how to do ${name}`, ...more });
const PIPELINE = readPipeline({
  steps: [
    step("backlog", "todo"),
    step("building", "in-progress", { isWorked: true, needsChecks: true }),
    step("reviewing", "in-progress", { isWorked: true, needsDecision: true }),
    step("done", "done"),
  ],
}) as Pipeline;

// The board a change made, or the test fails with why it was refused.
const ok = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused: ${change.refused.reason}`);
  return change.board;
};
const refusal = (change: Change) => ("refused" in change ? change.refused.code : "not refused");

const withTask = () => ok(addTask(createBoard(PIPELINE), { id: "t1", title: "Bake bread", description: "One loaf" }));
const building = () => ok(moveTask(withTask(), "t1", "building", { isConfirmed: true }));
const started = (board = building()) => {
  const assigned = ok(assign(board, "t1", { by: "lead", to: "baker", atIso: AT }));
  const id = assigned.assignments.at(-1)!.fhir.id;
  return { board: ok(startAssignment(assigned, id, AT)), id };
};
const reportFor = (board: Board, id: string, more: Partial<FhirTask> & Record<string, unknown> = {}): FhirTask => {
  const kept = board.assignments.find(({ fhir }) => fhir.id === id)!.fhir;
  return {
    ...kept,
    status: "completed",
    executionPeriod: { start: kept.executionPeriod!.start, end: LATER },
    output: [{ type: { text: "summary" }, valueString: "Baked it" }, { type: { text: "check" }, valueString: "pass: it rose" }],
    ...more,
  };
};
const failure = (board: Board, id: string, why: string) => reportFor(board, id, { status: "failed", statusReason: { text: why }, output: [{ type: { text: "summary" }, valueString: "Couldn't" }] });

describe("pipelines", () => {
  test.each([
    [{}, "a pipeline needs a list of steps"],
    [{ steps: [step("a", "maybe")] }, "a's status is one of todo, in-progress, done"],
    [{ steps: [step("a", "todo"), step("a", "done")] }, "two steps are called a"],
    [{ steps: [{ name: "a", status: "todo" }] }, "a needs words for what it needs and its rules"],
  ])("a pipeline that can't be one says why (%#)", (value, problem) => {
    expect(readPipeline(value)).toEqual({ problem });
  });
});

describe("tasks", () => {
  test("a new task starts in the first step, and its id is its own", () => {
    expect(withTask().tasks).toEqual([{ id: "t1", title: "Bake bread", description: "One loaf", step: "backlog", status: "todo" }]);
    expect(refusal(addTask(withTask(), { id: "t1", title: "Again", description: "x" }))).toBe("taken");
    expect(refusal(addTask(withTask(), { id: "../t", title: "Bad", description: "x" }))).toBe("invalid");
  });

  test("going into a step with another status needs a yes, and without one the task stays", () => {
    const board = withTask();
    const refused = moveTask(board, "t1", "building", { isConfirmed: false });
    expect(refusal(refused)).toBe("needs-confirm");
    expect("refused" in refused && refused.refused.reason).toContain("what building needs");
    expect(ok(moveTask(board, "t1", "building", { isConfirmed: true })).tasks[0]).toMatchObject({ step: "building", status: "in-progress" });
  });

  test("a task can go to any step, back too, and between steps with one status it needs no yes", () => {
    const reviewing = ok(moveTask(building(), "t1", "reviewing", { isConfirmed: false }));
    expect(ok(moveTask(reviewing, "t1", "building", { isConfirmed: false })).tasks[0]!.step).toBe("building");
    expect(ok(moveTask(reviewing, "t1", "backlog", { isConfirmed: true })).tasks[0]!.status).toBe("todo");
  });

  test("a task being worked on doesn't move until that's over", () => {
    const { board, id } = started();
    expect(refusal(moveTask(board, "t1", "reviewing", { isConfirmed: true }))).toBe("has-open-assignment");
    expect(ok(moveTask(ok(cancelAssignment(board, id, "changed plans", LATER)), "t1", "reviewing", { isConfirmed: true })).tasks[0]!.step).toBe("reviewing");
  });
});

describe("assignments", () => {
  test("an assignment is a FHIR R5 Task: who asked, who has it, its step and its task", () => {
    const { board, id } = started();
    expect(board.assignments[0]!.fhir).toEqual({
      resourceType: "Task",
      id,
      status: "in-progress",
      intent: "order",
      businessStatus: { text: "building" },
      focus: { reference: "Task/t1" },
      requester: { display: "lead" },
      owner: { display: "baker" },
      authoredOn: AT,
      executionPeriod: { start: AT },
    });
  });

  test("one open assignment per task, and none in a step nobody works in", () => {
    const { board } = started();
    expect(refusal(assign(board, "t1", { by: "lead", to: "baker", atIso: AT }))).toBe("has-open-assignment");
    expect(refusal(assign(withTask(), "t1", { by: "lead", to: "baker", atIso: AT }))).toBe("not-worked");
  });

  test("statuses only change the ways FHIR allows", () => {
    const { board, id } = started();
    expect(refusal(startAssignment(board, id, AT))).toBe("wrong-status");
    const done = ok(reportAssignment(board, id, reportFor(board, id)));
    expect(refusal(cancelAssignment(done, id, "too late", LATER))).toBe("wrong-status");
  });

  test("ids are never used twice, even after a cancel", () => {
    const { board, id } = started();
    const again = ok(assign(ok(cancelAssignment(board, id, "x", LATER)), "t1", { by: "lead", to: "baker", atIso: LATER }));
    expect(new Set(again.assignments.map(({ fhir }) => fhir.id)).size).toBe(2);
  });
});

describe("reports", () => {
  test("a good report is kept as sent, and waits to be accepted", () => {
    const { board, id } = started();
    const reported = ok(reportAssignment(board, id, reportFor(board, id)));
    expect(reported.assignments[0]!.fhir.status).toBe("completed");
    expect(whatsNext(reported).toCheck.map(({ fhir }) => fhir.id)).toEqual([id]);
    expect(whatsNext(ok(acceptReport(reported, id))).toCheck).toEqual([]);
  });

  test("a finding reaches the task it names as a note once the report is accepted, and must name a real task", () => {
    const { board, id } = started(ok(addTask(building(), { id: "t2", title: "Slice bread", description: "Thin" })));
    const finding = (value: string) => reportFor(board, id, { output: [{ type: { text: "summary" }, valueString: "Baked it" }, { type: { text: "check" }, valueString: "pass: it rose" }, { type: { text: "finding" }, valueString: value }] });
    expect(refusal(reportAssignment(board, id, finding("t9: crust is hard")))).toBe("bad-report");
    expect(refusal(reportAssignment(board, id, finding("crust is hard")))).toBe("bad-report");
    const reported = ok(reportAssignment(board, id, finding("t2: crust is hard, use a bread knife")));
    expect(reported.notes.filter((note) => note.task === "t2")).toEqual([]);
    const notes = ok(acceptReport(reported, id)).notes.filter((note) => note.task === "t2");
    expect(notes.map((note) => note.text)).toEqual([`finding from t1 (${id}): crust is hard, use a bread knife`]);
  });

  test("a report is looked at once: a second accept, or accepting a rejected one, is refused", () => {
    const { board, id } = started(ok(addTask(building(), { id: "t2", title: "Slice bread", description: "Thin" })));
    const reported = ok(reportAssignment(board, id, reportFor(board, id, { output: [{ type: { text: "summary" }, valueString: "Baked it" }, { type: { text: "check" }, valueString: "pass: it rose" }, { type: { text: "finding" }, valueString: "t2: crust is hard" }] })));
    expect(refusal(acceptReport(ok(acceptReport(reported, id)), id))).toBe("wrong-status");
    const rejected = ok(rejectReport(reported, id, "it didn't rise"));
    expect(refusal(acceptReport(rejected, id))).toBe("wrong-status");
    expect(rejected.notes.filter((note) => note.task === "t2")).toEqual([]);
  });

  test("a finished report can't be sent again, even to fix it", () => {
    const { board, id } = started();
    const reported = ok(reportAssignment(board, id, reportFor(board, id)));
    expect(refusal(reportAssignment(reported, id, reportFor(board, id, { output: [{ type: { text: "summary" }, valueString: "Better" }, { type: { text: "check" }, valueString: "pass: more" }] })))).toBe("bad-report");
  });

  const broken: [string, (board: Board, id: string) => unknown, string][] = [
    ["not an object", () => "done", "a report is a FHIR Task"],
    ["another assignment's id", (board, id) => reportFor(board, id, { id: "a9" }), 'id is "a1"'],
    ["a changed step", (board, id) => reportFor(board, id, { businessStatus: { text: "done" } }), "stay as they were"],
    ["still in progress", (board, id) => reportFor(board, id, { status: "in-progress" }), 'status is "completed" or "failed"'],
    ["no end time", (board, id) => reportFor(board, id, { executionPeriod: { start: AT } }), "has an end"],
    ["a new start time", (board, id) => reportFor(board, id, { executionPeriod: { start: LATER, end: LATER } }), "keeps its start"],
    ["a failure with no reason", (board, id) => reportFor(board, id, { status: "failed" }), "says why"],
    ["no summary", (board, id) => reportFor(board, id, { output: [{ type: { text: "check" }, valueString: "pass: x" }] }), "one summary"],
    ["an unknown output", (board, id) => reportFor(board, id, { output: [{ type: { text: "summary" }, valueString: "x" }, { type: { text: "mood" }, valueString: "good" }] }), "each output has type.text"],
    ["a long output", (board, id) => reportFor(board, id, { output: [{ type: { text: "summary" }, valueString: "x".repeat(ASSIGNMENT_LIMITS.maxTextLength + 1) }] }), "up to 300 characters"],
    ["a vague check", (board, id) => reportFor(board, id, { output: [{ type: { text: "summary" }, valueString: "x" }, { type: { text: "check" }, valueString: "looks fine" }] }), 'checks read "pass: <what>"'],
    ["no checks where they're needed", (board, id) => reportFor(board, id, { output: [{ type: { text: "summary" }, valueString: "x" }] }), "at least one check"],
    ["too big", (board, id) => reportFor(board, id, { note: Array.from({ length: 40 }, () => ({ text: "y".repeat(200) })) }), "at most 4000 bytes"],
  ];
  test.each(broken)("one with %s isn't saved, and says what to fix", (_name, make, said) => {
    const { board, id } = started();
    const refused = reportAssignment(board, id, make(board, id));
    expect(refusal(refused)).toBe("bad-report");
    expect("refused" in refused && refused.refused.reason).toContain(said);
  });

  test("a review needs a decision", () => {
    const reviewing = ok(moveTask(building(), "t1", "reviewing", { isConfirmed: false }));
    const { board, id } = started(reviewing);
    expect(refusal(reportAssignment(board, id, reportFor(board, id)))).toBe("bad-report");
    const decided = reportFor(board, id, { output: [{ type: { text: "summary" }, valueString: "Checked" }, { type: { text: "decision" }, valueString: "send-back:building" }] });
    expect(ok(reportAssignment(board, id, decided)).assignments[0]!.fhir.status).toBe("completed");
  });

  test("a review can't send a task back to a step that isn't there", () => {
    const { board, id } = started(ok(moveTask(building(), "t1", "reviewing", { isConfirmed: false })));
    const typo = reportFor(board, id, { output: [{ type: { text: "summary" }, valueString: "Checked" }, { type: { text: "decision" }, valueString: "send-back:bulding" }] });
    const refused = reportAssignment(board, id, typo);
    expect(refusal(refused)).toBe("bad-report");
    expect("refused" in refused && refused.refused.reason).toContain("bulding, and there's no such step");
  });

  test("the report format names every rule a report is held to", () => {
    for (const said of ["completed", "failed", "statusReason", "summary", "check", "decision", "4000"]) expect(REPORT_FORMAT).toContain(said);
  });
});

describe("what's next", () => {
  test("a task whose step is done isn't given out again before it moves, but one sent back is", () => {
    const { board, id } = started();
    const done = ok(acceptReport(ok(reportAssignment(board, id, reportFor(board, id))), id));
    expect(whatsNext(done).toAssign).toEqual([]);
    const review = started(ok(moveTask(done, "t1", "reviewing", { isConfirmed: false })));
    const sentBack = reportFor(review.board, review.id, { output: [{ type: { text: "summary" }, valueString: "x" }, { type: { text: "decision" }, valueString: "send-back:building" }] });
    const back = ok(moveTask(ok(reportAssignment(review.board, review.id, sentBack)), "t1", "building", { isConfirmed: false }));
    expect(whatsNext(back).toAssign.map(({ id: task }) => task)).toEqual(["t1"]);
  });

  test("a task moved back into a step it already finished, with nothing done since, is given out again", () => {
    const { board, id } = started();
    const done = ok(acceptReport(ok(reportAssignment(board, id, reportFor(board, id))), id));
    const away = ok(moveTask(done, "t1", "reviewing", { isConfirmed: false }));
    expect(whatsNext(ok(moveTask(away, "t1", "building", { isConfirmed: false }))).toAssign.map(({ id: task }) => task)).toEqual(["t1"]);
  });
});

describe("failing", () => {
  const failTwice = () => {
    const first = started();
    const failedOnce = ok(reportAssignment(first.board, first.id, failure(first.board, first.id, "no flour")));
    const second = started(failedOnce);
    return { board: ok(reportAssignment(second.board, second.id, failure(second.board, second.id, "still no flour"))), failedOnce };
  };

  test("one failure leaves the task free for a second try", () => {
    const { failedOnce } = failTwice();
    expect(failedOnce.tasks[0]!.heldBecause).toBeUndefined();
    expect(whatsNext(failedOnce).toAssign.map(({ id }) => id)).toEqual(["t1"]);
  });

  test("a second failure in a row holds the task for a person, and no third try can be made", () => {
    const { board } = failTwice();
    expect(board.tasks[0]!.heldBecause).toContain("still no flour");
    expect(refusal(assign(board, "t1", { by: "lead", to: "baker", atIso: LATER }))).toBe("held");
    expect(whatsNext(board)).toMatchObject({ toAssign: [], held: [{ id: "t1" }] });
  });

  test("a person releases it, saying why, and it can be tried again", () => {
    const released = ok(releaseTask(failTwice().board, "t1", { by: "joe", why: "flour's here", atIso: LATER }));
    expect(released.notes.at(-1)).toMatchObject({ by: "joe", text: "released: flour's here" });
    expect(refusal(assign(released, "t1", { by: "lead", to: "baker", atIso: LATER }))).toBe("not refused");
  });

  test("whoever gives out work can hold a task for a person, saying why, and a person releases it", () => {
    const held = ok(holdTask(withTask(), "t1", { by: "lead", why: "keeps coming back half done", atIso: AT }));
    expect(held.tasks[0]!.heldBecause).toBe("keeps coming back half done");
    expect(held.notes.at(-1)!.text).toBe("held: keeps coming back half done");
    expect(refusal(holdTask(held, "t1", { by: "lead", why: "again", atIso: AT }))).toBe("held");
    expect(refusal(holdTask(withTask(), "t1", { by: "lead", why: "", atIso: AT }))).toBe("invalid");
    expect(ok(releaseTask(held, "t1", { by: "joe", why: "fixed the spec", atIso: LATER })).tasks[0]!.heldBecause).toBeUndefined();
  });

  test("a completed report found not right counts as a failed try: given out again, then held", () => {
    const first = started();
    const done = ok(reportAssignment(first.board, first.id, reportFor(first.board, first.id)));
    const rejected = ok(rejectReport(done, first.id, "its tests fail when run again"));
    expect(rejected.assignments[0]).toMatchObject({ isAccepted: true, rejectedBecause: "its tests fail when run again", fhir: { status: "completed" } });
    expect(whatsNext(rejected).toAssign.map(({ id }) => id)).toEqual(["t1"]);
    expect(refusal(rejectReport(rejected, first.id, "again"))).toBe("wrong-status");
    const second = started(rejected);
    const failedAgain = ok(reportAssignment(second.board, second.id, failure(second.board, second.id, "no flour")));
    expect(failedAgain.tasks[0]!.heldBecause).toContain("failed 2 times in a row");
  });

  test("a release is a fresh start: one more failure doesn't hold it again, two do", () => {
    const first = started();
    const failedOnce = ok(reportAssignment(first.board, first.id, failure(first.board, first.id, "a")));
    const second = started(failedOnce);
    const held = ok(reportAssignment(second.board, second.id, failure(second.board, second.id, "b")));
    const released = ok(releaseTask(held, "t1", { by: "joe", why: "fixed", atIso: LATER }));
    const third = started(released);
    const afterOne = ok(reportAssignment(third.board, third.id, failure(third.board, third.id, "c")));
    expect(afterOne.tasks[0]!.heldBecause).toBeUndefined();
    const fourth = started(afterOne);
    expect(ok(reportAssignment(fourth.board, fourth.id, failure(fourth.board, fourth.id, "d"))).tasks[0]!.heldBecause).toContain("failed 2 times");
  });

  test("a success between failures starts the count again, and a cancel doesn't count", () => {
    const first = started();
    const failed = ok(reportAssignment(first.board, first.id, failure(first.board, first.id, "x")));
    const cancelled = started(failed);
    const afterCancel = ok(cancelAssignment(cancelled.board, cancelled.id, "wrong baker", LATER));
    const second = started(afterCancel);
    const worked = ok(reportAssignment(second.board, second.id, reportFor(second.board, second.id)));
    const third = started(worked);
    expect(ok(reportAssignment(third.board, third.id, failure(third.board, third.id, "y"))).tasks[0]!.heldBecause).toBeUndefined();
  });
});

describe("briefings and saved boards", () => {
  test("whoever takes an assignment gets its task, its step's rules, what's next, and what came before", () => {
    const first = started();
    const failed = ok(reportAssignment(first.board, first.id, failure(first.board, first.id, "no flour")));
    const noted = ok(addNote(failed, { task: "t1", by: "lead", atIso: LATER, text: "Use rye" }));
    const { board, id } = started(noted);
    expect(briefingFor(board, id)).toMatchObject({
      task: { id: "t1", title: "Bake bread" },
      step: { name: "building", rules: "how to do building" },
      nextStepNeeds: "what reviewing needs",
      history: [{ status: "failed", why: "no flour" }],
      notes: [{ text: "Use rye" }],
    });
    expect(briefingFor(board, "nope")).toBeNull();
  });

  test("a board saved as JSON reads back the same, and a broken one says why", () => {
    const { board } = started();
    expect(readBoard(JSON.parse(JSON.stringify(board)))).toEqual(board);
    expect(readBoard({ pipeline: PIPELINE, tasks: [] })).toEqual({ problem: "a board has lists of tasks, assignments and notes" });
  });
});
