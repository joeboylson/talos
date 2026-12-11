import { describe, expect, test } from "bun:test";
import { cancelAssignment, claim, expireClaims, lockHeld, lockHolder, unclaim } from "../claims";
import { isOpen } from "../fhir";
import type { FhirTask } from "../fhir";
import { giveStep } from "../give";
import { applyOutcome } from "../moves";
import type { Outcome } from "../moves";
import { DONE } from "../shapes";
import type { Board, Change, Task, Workflow } from "../shapes";
import { addTask, createBoard, taskOf } from "../tasks";

// build and test share a lock (one folder, one at a time); ship has another.
const WORKFLOW: Workflow = {
  steps: {
    plan: { worker: "read", next: ["build"] },
    build: { worker: "edit", lock: "folder", next: ["test"] },
    test: { run: "tests", lock: "folder", next: ["ship"] },
    ship: { worker: "edit", lock: "deploy", next: [DONE] },
  },
  order: ["plan", "build", "test", "ship"],
};

const NOW = "2026-03-01T10:00:00Z";
const LATER = "2026-03-01T11:00:00Z";
const EARLIER = "2026-03-01T09:00:00Z";

const ok = (change: Change): Board => {
  if ("refused" in change) throw new Error(`refused: ${change.refused.code}: ${change.refused.reason}`);
  return change.board;
};
const code = (change: Change): string => ("refused" in change ? change.refused.code : "not refused");
const add = (board: Board, id: string, step: string) => {
  const added = ok(addTask(board, { id, title: id, type: "task" }));
  return { ...added, tasks: added.tasks.map((task) => (task.id === id ? { ...task, step } : task)) };
};
const patch = (board: Board, id: string, changes: Partial<Task>): Board => ({ ...board, tasks: board.tasks.map((each) => (each.id === id ? { ...each, ...changes } : each)) });
const task = (board: Board, id: string) => taskOf(board, id)!;
const empty = () => createBoard(WORKFLOW);
const out = (move: string, extra: Partial<Outcome> = {}): Outcome => ({ move, proof: {}, by: "worker", atIso: NOW, ...extra });

describe("claim", () => {
  test("a task is claimed by someone until a time", () => {
    const board = ok(claim(add(empty(), "T", "plan"), "T", "loop-a", LATER));
    expect(task(board, "T").claim).toEqual({ by: "loop-a", untilIso: LATER });
  });

  test("the assignment it was given out as is kept with the claim", () => {
    const board = ok(claim(add(empty(), "T", "plan"), "T", "loop-a", LATER, "a1"));
    expect(task(board, "T").claim).toEqual({ by: "loop-a", assignment: "a1", untilIso: LATER });
  });

  test("the board it was given is not changed", () => {
    const before = add(empty(), "T", "plan");
    ok(claim(before, "T", "loop-a", LATER));
    expect(task(before, "T").claim).toBeUndefined();
  });

  test("a task that isn't there, or is done, is refused", () => {
    expect(code(claim(empty(), "nope", "a", LATER))).toBe("unknown-task");
    expect(code(claim(add(empty(), "T", DONE), "T", "a", LATER))).toBe("done");
  });

  test("a claim says who and until when, as a time", () => {
    const board = add(empty(), "T", "plan");
    expect(code(claim(board, "T", "  ", LATER))).toBe("invalid");
    expect(code(claim(board, "T", "a", "tomorrow"))).toBe("invalid");
    expect(code(claim(board, "T", "a", ""))).toBe("invalid");
    expect(code(claim(board, "T", "a", LATER, " "))).toBe("invalid");
  });

  test("one claim per task: a second, even by the same claimer, is refused", () => {
    const board = ok(claim(add(empty(), "T", "plan"), "T", "loop-a", LATER));
    const again = claim(board, "T", "loop-b", LATER);
    expect(code(again)).toBe("claimed");
    expect("refused" in again && again.refused.reason).toContain("loop-a");
    expect(code(claim(board, "T", "loop-a", LATER))).toBe("claimed");
  });

  test("a held task can't be claimed", () => {
    expect(code(claim(patch(add(empty(), "T", "plan"), "T", { heldBecause: "plan failed 2 times in a row" }), "T", "a", LATER))).toBe("held");
  });

  test("a waiting task can't be claimed", () => {
    const board = add(add(empty(), "T", "plan"), "T-1", "plan");
    expect(code(claim(patch(board, "T-1", { parent: "T" }), "T", "a", LATER))).toBe("waiting");
  });

  test("two tasks at steps with no lock are each claimed", () => {
    const board = ok(claim(add(add(empty(), "A", "plan"), "B", "plan"), "A", "x", LATER));
    expect(code(claim(board, "B", "y", LATER))).toBe("not refused");
  });
});

describe("lockHeld", () => {
  test("a lock is free while no task at a step with it has a claim", () => {
    const board = add(add(empty(), "A", "build"), "B", "test");
    expect(lockHeld(board, "folder")).toBe(false);
    expect(lockHolder(board, "folder")).toBeUndefined();
  });

  test("a claim at one step holds the lock for every step that shares it", () => {
    const board = ok(claim(add(add(empty(), "A", "build"), "B", "test"), "A", "x", LATER));
    expect(lockHeld(board, "folder")).toBe(true);
    expect(lockHolder(board, "folder")?.id).toBe("A");
    expect(lockHeld(board, "deploy")).toBe(false);
  });

  test("a task at a step with the same lock can't be claimed while it is held", () => {
    const held = ok(claim(add(add(empty(), "A", "build"), "B", "test"), "A", "x", LATER));
    const change = claim(held, "B", "y", LATER);
    expect(code(change)).toBe("locked");
    expect("refused" in change && change.refused.reason).toContain("folder");
    expect("refused" in change && change.refused.reason).toContain("A");
  });

  test("a task at another lock, or at a step with none, is not kept out", () => {
    const held = ok(claim(add(add(add(empty(), "A", "build"), "B", "ship"), "C", "plan"), "A", "x", LATER));
    expect(code(claim(held, "B", "y", LATER))).toBe("not refused");
    expect(code(claim(held, "C", "y", LATER))).toBe("not refused");
  });

  test("the lock is looked at as the claimed task's step is now, not as it was claimed", () => {
    const held = ok(claim(add(empty(), "A", "build"), "A", "x", LATER));
    expect(lockHeld(patch(held, "A", { step: "ship" }), "folder")).toBe(false);
    expect(lockHeld(patch(held, "A", { step: "ship" }), "deploy")).toBe(true);
  });

  test("a task's own claim doesn't hold the lock against it when it is left out", () => {
    const held = ok(claim(add(empty(), "A", "build"), "A", "x", LATER));
    expect(lockHeld(held, "folder")).toBe(true);
    expect(lockHeld(held, "folder", "A")).toBe(false);
  });

  test("once the claim is gone, the lock is free", () => {
    const held = ok(claim(add(add(empty(), "A", "build"), "B", "test"), "A", "x", LATER));
    expect(lockHeld(ok(unclaim(held, "A", NOW)), "folder")).toBe(false);
    expect(code(claim(ok(unclaim(held, "A", NOW)), "B", "y", LATER))).toBe("not refused");
  });
});

describe("unclaim", () => {
  test("hands a claim back", () => {
    const board = ok(unclaim(ok(claim(add(empty(), "T", "plan"), "T", "a", LATER)), "T", NOW));
    expect("claim" in task(board, "T")).toBe(false);
  });

  test("an unclaimed or unknown task is refused", () => {
    expect(code(unclaim(add(empty(), "T", "plan"), "T", NOW))).toBe("not-claimed");
    expect(code(unclaim(empty(), "nope", NOW))).toBe("unknown-task");
  });

  test("a time that can't be read is refused, and the claim stays", () => {
    const board = ok(claim(add(empty(), "T", "plan"), "T", "a", LATER));
    expect(code(unclaim(board, "T", "later"))).toBe("invalid");
    expect(task(board, "T").claim).toEqual({ by: "a", untilIso: LATER });
  });
});

describe("unclaim: the assignment the claim named", () => {
  const fhir = (id: string, status: FhirTask["status"]): FhirTask => ({
    resourceType: "Task", id, status, intent: "order", businessStatus: { text: "plan" }, focus: { reference: "Task/A" },
    requester: { display: "board" }, owner: { display: "loop-a" }, authoredOn: EARLIER, executionPeriod: { start: EARLIER },
  });
  const withAssignment = (id: string, status: FhirTask["status"] = "in-progress"): Board => ({
    ...add(empty(), "A", "plan"),
    assignments: [{ task: "A", step: "plan", fhir: fhir(id, status), isAccepted: false }],
  });
  const statusOf = (board: Board, id: string) => board.assignments.find((each) => each.fhir.id === id)!.fhir.status;

  test("handing the claim back cancels its open assignment, ending it at the time given", () => {
    const board = ok(claim(withAssignment("a1"), "A", "loop-a", LATER, "a1"));
    const after = ok(unclaim(board, "A", NOW));
    expect("claim" in task(after, "A")).toBe(false);
    expect(statusOf(after, "a1")).toBe("cancelled");
    expect(after.assignments[0]!.fhir.executionPeriod).toEqual({ start: EARLIER, end: NOW });
  });

  test("a requested assignment is cancelled too", () => {
    const board = ok(claim(withAssignment("a1", "requested"), "A", "loop-a", LATER, "a1"));
    expect(statusOf(ok(unclaim(board, "A", NOW)), "a1")).toBe("cancelled");
  });

  test("an assignment that is finished already stays as it is", () => {
    const board = ok(claim(withAssignment("a1", "completed"), "A", "loop-a", LATER, "a1"));
    const after = ok(unclaim(board, "A", NOW));
    expect(statusOf(after, "a1")).toBe("completed");
    expect("claim" in task(after, "A")).toBe(false);
  });

  test("a claim with no assignment, or one the board doesn't have, only gives the task back", () => {
    const plain = ok(claim(withAssignment("a1"), "A", "loop-a", LATER));
    expect(statusOf(ok(unclaim(plain, "A", NOW)), "a1")).toBe("in-progress");
    const ghost = ok(claim(add(empty(), "A", "plan"), "A", "loop-a", LATER, "ghost"));
    const after = ok(unclaim(ghost, "A", NOW));
    expect("claim" in task(after, "A")).toBe(false);
    expect(after.assignments).toEqual([]);
  });

  test("a claim given out by giveStep is handed back with its assignment, and the step can be given again with one open", () => {
    const first = giveStep(add(empty(), "A", "plan"), "A", { by: "loop-a", atIso: EARLIER, untilIso: LATER });
    if ("refused" in first) throw new Error(first.refused.reason);
    const handedBack = ok(unclaim(first.board, "A", NOW));
    expect(statusOf(handedBack, "a1")).toBe("cancelled");
    const again = giveStep(handedBack, "A", { by: "loop-b", atIso: NOW, untilIso: LATER });
    if ("refused" in again) throw new Error(again.refused.reason);
    expect(again.board.assignments.filter((each) => each.task === "A" && isOpen(each.fhir.status)).map((each) => each.fhir.id)).toEqual(["a2"]);
  });

  test("the board it was given is not changed", () => {
    const board = ok(claim(withAssignment("a1"), "A", "loop-a", LATER, "a1"));
    const before = JSON.stringify(board);
    ok(unclaim(board, "A", NOW));
    expect(JSON.stringify(board)).toBe(before);
  });
});

describe("expireClaims", () => {
  const claimed = () => ok(claim(add(add(empty(), "A", "plan"), "B", "plan"), "A", "x", LATER));

  test("a claim whose time has passed is reopened", () => {
    const board = ok(expireClaims(claimed(), "2026-03-01T12:00:00Z"));
    expect("claim" in task(board, "A")).toBe(false);
  });

  test("a claim whose time hasn't come stays", () => {
    expect(task(ok(expireClaims(claimed(), EARLIER)), "A").claim).toEqual({ by: "x", untilIso: LATER });
  });

  test("a claim ends the moment its time comes", () => {
    expect("claim" in task(ok(expireClaims(claimed(), LATER)), "A")).toBe(false);
  });

  test("only the expired ones go, and everything else is as it was", () => {
    const board = ok(claim(claimed(), "B", "y", "2026-03-01T13:00:00Z"));
    const after = ok(expireClaims(board, "2026-03-01T12:00:00Z"));
    expect("claim" in task(after, "A")).toBe(false);
    expect(task(after, "B").claim).toEqual({ by: "y", untilIso: "2026-03-01T13:00:00Z" });
    expect(after.tasks.map((each) => each.step)).toEqual(["plan", "plan"]);
  });

  test("a claim that can't be read as a time has run out", () => {
    const board = patch(add(empty(), "T", "plan"), "T", { claim: { by: "x", untilIso: "soon" } });
    expect("claim" in task(ok(expireClaims(board, NOW)), "T")).toBe(false);
  });

  test("a task can be claimed again once its claim has expired", () => {
    const board = ok(expireClaims(claimed(), "2026-03-01T12:00:00Z"));
    expect(code(claim(board, "A", "z", "2026-03-01T14:00:00Z"))).toBe("not refused");
  });

  test("an expired claim frees its lock", () => {
    const held = ok(claim(add(add(empty(), "A", "build"), "B", "test"), "A", "x", LATER));
    expect(lockHeld(ok(expireClaims(held, "2026-03-01T12:00:00Z")), "folder")).toBe(false);
  });

  test("a time that can't be read is refused", () => {
    expect(code(expireClaims(claimed(), "later"))).toBe("invalid");
  });
});

describe("expireClaims: the assignment the claim named", () => {
  const given = (id: string, status: FhirTask["status"] = "in-progress"): FhirTask => ({
    resourceType: "Task",
    id,
    status,
    intent: "order",
    businessStatus: { text: "plan" },
    focus: { reference: "Task/A" },
    requester: { display: "board" },
    owner: { display: "loop-a" },
    authoredOn: EARLIER,
    executionPeriod: { start: EARLIER },
  });
  const assignment = (id: string, status: FhirTask["status"] = "in-progress") => ({ task: "A", step: "plan", fhir: given(id, status), isAccepted: false });
  const withAssignments = (board: Board, ...each: ReturnType<typeof assignment>[]): Board => ({ ...board, assignments: each });
  const statusOf = (board: Board, id: string) => board.assignments.find((each) => each.fhir.id === id)!.fhir.status;
  const expired = "2026-03-01T12:00:00Z";

  test("an expired claim cancels its assignment, ending it at the time now", () => {
    const board = ok(claim(withAssignments(add(empty(), "A", "plan"), assignment("a1")), "A", "loop-a", LATER, "a1"));
    const after = ok(expireClaims(board, expired));
    expect(statusOf(after, "a1")).toBe("cancelled");
    expect(after.assignments[0]!.fhir.executionPeriod).toEqual({ start: EARLIER, end: expired });
  });

  test("a requested assignment is cancelled too", () => {
    const board = ok(claim(withAssignments(add(empty(), "A", "plan"), assignment("a1", "requested")), "A", "loop-a", LATER, "a1"));
    expect(statusOf(ok(expireClaims(board, expired)), "a1")).toBe("cancelled");
  });

  test("a claim that hasn't expired keeps its assignment as it was", () => {
    const board = ok(claim(withAssignments(add(empty(), "A", "plan"), assignment("a1")), "A", "loop-a", LATER, "a1"));
    expect(statusOf(ok(expireClaims(board, EARLIER)), "a1")).toBe("in-progress");
  });

  test("only the assignments of expired claims are cancelled", () => {
    const board = ok(claim(ok(claim(withAssignments(add(add(empty(), "A", "plan"), "B", "plan"), assignment("a1"), assignment("a2")), "A", "x", LATER, "a1")), "B", "y", "2026-03-01T13:00:00Z", "a2"));
    const after = ok(expireClaims(board, expired));
    expect(statusOf(after, "a1")).toBe("cancelled");
    expect(statusOf(after, "a2")).toBe("in-progress");
  });

  test("an assignment that is finished already stays as it is", () => {
    const board = ok(claim(withAssignments(add(empty(), "A", "plan"), assignment("a1", "completed")), "A", "loop-a", LATER, "a1"));
    const after = ok(expireClaims(board, expired));
    expect(statusOf(after, "a1")).toBe("completed");
    expect("claim" in task(after, "A")).toBe(false);
  });

  test("a claim with no assignment, or one the board doesn't have, only reopens the task", () => {
    const plain = ok(claim(withAssignments(add(empty(), "A", "plan"), assignment("a1")), "A", "loop-a", LATER));
    expect(statusOf(ok(expireClaims(plain, expired)), "a1")).toBe("in-progress");
    const unknown = ok(claim(add(empty(), "A", "plan"), "A", "loop-a", LATER, "ghost"));
    const after = ok(expireClaims(unknown, expired));
    expect("claim" in task(after, "A")).toBe(false);
    expect(after.assignments).toEqual([]);
  });

  test("the board it was given is not changed", () => {
    const board = ok(claim(withAssignments(add(empty(), "A", "plan"), assignment("a1")), "A", "loop-a", LATER, "a1"));
    const before = JSON.stringify(board);
    ok(expireClaims(board, expired));
    expect(JSON.stringify(board)).toBe(before);
  });
});

describe("cancelAssignment", () => {
  const fhir = (status: FhirTask["status"]): FhirTask => ({
    resourceType: "Task", id: "a1", status, intent: "order", businessStatus: { text: "plan" }, focus: { reference: "Task/A" },
    requester: { display: "board" }, owner: { display: "loop-a" }, authoredOn: EARLIER, executionPeriod: { start: EARLIER },
  });
  const boardWith = (status: FhirTask["status"]): Board => ({ ...empty(), assignments: [{ task: "A", step: "plan", fhir: fhir(status), isAccepted: false }] });

  test("a refused report's reason is kept on the assignment and in its statusReason", () => {
    const after = cancelAssignment(boardWith("in-progress"), "a1", LATER, "no summary");
    expect(after.assignments[0]).toMatchObject({ rejectedBecause: "no summary", fhir: { status: "cancelled", statusReason: { text: "no summary" } } });
  });

  test("without a reason there is no rejectedBecause", () => {
    expect("rejectedBecause" in cancelAssignment(boardWith("in-progress"), "a1", LATER).assignments[0]!).toBe(false);
  });

  test("a finished assignment only gets the reason", () => {
    const after = cancelAssignment(boardWith("completed"), "a1", LATER, "late");
    expect(after.assignments[0]).toMatchObject({ rejectedBecause: "late", fhir: { status: "completed" } });
  });
});

describe("a report ends the claim", () => {
  test("applying an outcome removes the task's claim, and with it the lock", () => {
    const held = ok(claim(add(empty(), "A", "build"), "A", "x", LATER));
    const after = ok(applyOutcome(held, "A", out("test")));
    expect("claim" in task(after, "A")).toBe(false);
    expect(lockHeld(after, "folder")).toBe(false);
  });

  test("an outcome that is refused leaves the claim as it was", () => {
    const held = ok(claim(add(empty(), "A", "build"), "A", "x", LATER));
    expect(code(applyOutcome(held, "A", out("ship")))).toBe("bad-move");
    expect(task(held, "A").claim).toEqual({ by: "x", untilIso: LATER });
  });
});
