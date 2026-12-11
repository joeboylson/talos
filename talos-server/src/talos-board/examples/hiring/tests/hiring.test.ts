import { describe, expect, test } from "bun:test";
import { taskOf } from "../../../index";
import { run } from "../main";

const said: string[] = [];
const board = run((line) => void said.push(line));
const task = (id: string) => taskOf(board, id)!;
// Signals are used up once a task moves on, so the notes are what show each arrived.
const signalled = (name: string): string[] => board.notes.filter((note) => note.text === `signal "${name}" arrived`).map((note) => note.task).sort();
const visited = (id: string) => task(id).history.map((visit) => visit.step);

describe("hiring", () => {
  test("both candidates, and the spinoff made for one of them, end done", () => {
    expect(board.tasks.map((each) => [each.id, each.step])).toEqual([
      ["C1", "done"],
      ["C2", "done"],
      ["C1-S1", "done"],
    ]);
  });

  test("the first reference check made a spinoff that held Alex there until it was done, then checked again", () => {
    expect(visited("C1")).toEqual(["screen", "check-references", "check-references", "interview", "interview", "offer", "answer"]);
    expect(task("C1").history[1]).toMatchObject({ move: "check-references", spinoffs: [{ title: "Reach the second referee" }] });
    expect(task("C1").history[2]).toMatchObject({ move: "interview" });
    const order = board.assignments.map((each) => `${each.task}@${each.step}`);
    expect(order.indexOf("C1-S1@check-references")).toBeLessThan(order.lastIndexOf("C1@check-references"));
    expect(order.filter((each) => each === "C1@check-references")).toHaveLength(2);
  });

  test("the spinoff did its one step, and the board skipped the rest for it: nothing to tick, no offer to make", () => {
    expect(task("C1-S1")).toMatchObject({ type: "spinoff", parent: "C1" });
    expect(visited("C1-S1")).toEqual(["check-references", "interview", "offer", "answer"]);
    expect(task("C1-S1").history.slice(1).every((visit) => visit.note?.startsWith("skipped") === true)).toBe(true);
    expect(board.assignments.filter((each) => each.task === "C1-S1").map((each) => each.step)).toEqual(["check-references"]);
  });

  test("the briefing for the last check shows what the spinoff came to", () => {
    expect(said.filter((line) => line.includes("C1 is given check-references for the last time"))).toHaveLength(1);
    expect(said).toContain("    | Its sub-tasks, as the board has them now:");
    expect(said.some((line) => line.includes("C1-S1 (spinoff)") && line.includes("last said: The second referee says Alex left to study"))).toBe(true);
    expect(said).toContain("    | - R2 [owner: hiring-manager] not ticked (hiring-manager ticks it, not you): The tasting panel is done");
  });

  test("Bo's file wouldn't open twice, which held the candidate until the recruiter released it", () => {
    expect(board.assignments.filter((each) => each.task === "C2" && each.step === "screen").map((each) => each.fhir.status)).toEqual(["failed", "failed", "completed"]);
    expect(said.some((line) => line.includes("HELD") && line.includes("screen failed 2 times in a row"))).toBe(true);
    expect(task("C2").heldBecause).toBeUndefined();
    expect(board.notes).toContainEqual({ task: "C2", by: "the recruiter", atIso: expect.any(String), text: "Bo emailed a PDF; use that one." });
    expect(visited("C2")).toEqual(["screen", "screen", "screen", "check-references", "interview", "offer", "answer"]);
  });

  test("each interview requirement was ticked by its owner, and the candidate waited for the people", () => {
    expect(task("C1").requirements).toMatchObject([
      { id: "R1", tickedBy: "worker", proof: "exercise marked 9 out of 10" },
      { id: "R2", tickedBy: "hiring-manager", proof: "Tasting panel on Wednesday: a strong yes" },
    ]);
    expect(task("C2").requirements).toMatchObject([{ id: "R1", tickedBy: "recruiter", proof: "Phone screen on Tuesday: good" }]);
    expect(said.some((line) => line.includes("C1") && line.includes("hiring-manager has not ticked R2"))).toBe(true);
    expect(said.some((line) => line.includes("C2") && line.includes("recruiter has not ticked R1"))).toBe(true);
  });

  test("each offer waited for the candidate's answer, and moved on only when it came", () => {
    expect(signalled("offer-answered")).toEqual(["C1", "C2"]);
    expect(board.signals).toEqual({ C1: [], C2: [] });
    expect(said.some((line) => line.includes("C1: answer -> done"))).toBe(true);
    expect(said.some((line) => line.includes("C2: answer -> done"))).toBe(true);
  });

  test("every assignment was finished and looked at, none left open", () => {
    expect(board.assignments.every((each) => ["completed", "failed"].includes(each.fhir.status) && each.isAccepted)).toBe(true);
    expect(board.assignments.filter((each) => each.fhir.status === "failed")).toHaveLength(2);
  });

  test("it runs the same every time", () => {
    const again: string[] = [];
    run((line) => void again.push(line));
    expect(again).toEqual(said);
  });
});
