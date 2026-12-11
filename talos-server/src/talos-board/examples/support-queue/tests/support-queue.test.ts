import { describe, expect, test } from "bun:test";
import { taskOf } from "../../../index";
import { run } from "../main";

const said: string[] = [];
const board = run((line) => void said.push(line));
const task = (id: string) => taskOf(board, id)!;
// Signals are used up once a task moves on, so the notes are what show each arrived.
const signalled = (name: string): string[] => board.notes.filter((note) => note.text === `signal "${name}" arrived`).map((note) => note.task).sort();
const visited = (id: string) => task(id).history.map((visit) => visit.step);

describe("support-queue", () => {
  test("every ticket, and the one the replies turned up, ends done", () => {
    expect(board.tasks.map((each) => [each.id, each.step])).toEqual([
      ["T1", "done"],
      ["T2", "done"],
      ["T3", "done"],
      ["FU1", "done"],
    ]);
  });

  test("the reviewer sent T2's reply back, and the ticket went on once it was rewritten", () => {
    expect(visited("T2")).toEqual(["triage", "reply", "review", "reply", "review", "sign-off", "send", "await-customer"]);
    expect(task("T2").history[2]).toMatchObject({ step: "review", move: "reply", sentBack: true });
    expect(task("T2").history[4]).toMatchObject({ step: "review", move: "sign-off" });
    expect(task("T2").history[4]!.sentBack).toBeUndefined();
    expect(board.notes).toContainEqual({ task: "T2", by: "desk-agent", atIso: expect.any(String), text: "Open with an apology; the customer has waited a week." });
    expect(said.some((line) => line.includes("T2: review -> reply (sent back)"))).toBe(true);
  });

  test("T3's report was refused twice, which held the ticket until a person released it", () => {
    const tries = board.assignments.filter((each) => each.task === "T3" && each.step === "triage");
    expect(tries.map((each) => each.fhir.status)).toEqual(["cancelled", "cancelled", "completed"]);
    expect(tries.slice(0, 2).every((each) => each.rejectedBecause?.includes("one summary output") === true && !each.isAccepted)).toBe(true);
    expect(said.filter((line) => line.includes("T3: report refused (bad-report)"))).toHaveLength(2);
    expect(said.some((line) => line.includes("HELD") && line.includes("triage failed 2 times in a row"))).toBe(true);
    expect(task("T3").heldBecause).toBeUndefined();
    expect(board.notes).toContainEqual({ task: "T3", by: "the support lead", atIso: expect.any(String), text: "Use the damaged-parcel macro; the photos are attached." });
  });

  test("a second problem in T1's reply became a ticket that waited for T1", () => {
    expect(task("FU1")).toMatchObject({ type: "followup", after: "T1", refs: { "found by": "T1", finding: "Duplicate invoice emails" } });
    const order = board.assignments.map((each) => each.task);
    expect(order.indexOf("FU1")).toBeGreaterThan(order.lastIndexOf("T1"));
    expect(said.some((line) => line.includes("+ new followup FU1"))).toBe(true);
  });

  test("a question for a person is said, and never kept on the board", () => {
    expect(said.some((line) => line.includes("question for a person (not kept): Is a refund this size within my limit?"))).toBe(true);
    expect(JSON.stringify(board)).not.toContain("within my limit");
  });

  test("T1's requirements were ticked by their owners: the desk, then finance, who T1 waited for", () => {
    expect(task("T1").requirements).toMatchObject([
      { id: "R1", tickedBy: "worker" },
      { id: "R2", tickedBy: "finance", proof: "Approved in the refund queue" },
    ]);
    expect(said.some((line) => line.includes("T1") && line.includes("finance has not ticked R2"))).toBe(true);
    expect(visited("T1")).toEqual(["triage", "reply", "review", "sign-off", "sign-off", "send", "await-customer"]);
  });

  test("tickets with nothing to tick skipped the sign-off", () => {
    expect(task("T2").history.find((visit) => visit.step === "sign-off")!.note).toContain("skipped");
    expect(task("T3").history.find((visit) => visit.step === "sign-off")!.note).toContain("skipped");
  });

  test("every ticket waited for its customer's signal, and moved on only when it came", () => {
    expect(signalled("customer-replied")).toEqual(["FU1", "T1", "T2", "T3"]);
    expect(board.signals).toEqual({ T1: [], T2: [], T3: [], FU1: [] });
    expect(said.some((line) => line.includes("T1: await-customer -> done"))).toBe(true);
  });

  test("every assignment but the refused ones was finished and looked at", () => {
    const refused = board.assignments.filter((each) => each.fhir.status === "cancelled");
    expect(refused).toHaveLength(2);
    expect(board.assignments.filter((each) => each !== refused[0] && each !== refused[1]).every((each) => each.fhir.status === "completed" && each.isAccepted)).toBe(true);
  });

  test("it runs the same every time", () => {
    const again: string[] = [];
    run((line) => void again.push(line));
    expect(again).toEqual(said);
  });
});
