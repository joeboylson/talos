import { describe, expect, test } from "bun:test";
import { taskOf } from "../../../index";
import { run } from "../main";

const said: string[] = [];
const board = run((line) => void said.push(line));
const task = (id: string) => taskOf(board, id)!;
// Signals are used up once a task moves on, so the notes are what show each arrived.
const signalled = (name: string): string[] => board.notes.filter((note) => note.text === `signal "${name}" arrived`).map((note) => note.task).sort();
const visited = (id: string) => task(id).history.map((visit) => visit.step);

describe("bakery-orders", () => {
  test("every order, and everything made from them, ends done", () => {
    expect(board.tasks.map((each) => [each.id, each.step])).toEqual([
      ["O1", "done"],
      ["O2", "done"],
      ["O3", "done"],
      ["O2-S1", "done"],
      ["FU1", "done"],
    ]);
  });

  test("the tasting of the rye made a spinoff that held it at tasting, and tasted it again once the spinoff was done", () => {
    expect(task("O2-S1")).toMatchObject({ type: "spinoff", parent: "O2" });
    expect(visited("O2")).toEqual(["check-order", "bake", "cool", "taste", "taste", "hand-over"]);
    expect(task("O2").history[3]).toMatchObject({ move: "taste", spinoffs: [{ title: "Re-bake four loaves" }] });
    const order = board.assignments.map((each) => `${each.task}@${each.step}`);
    expect(order.indexOf("O2-S1@taste")).toBeLessThan(order.lastIndexOf("O2@taste"));
    expect(order.filter((each) => each === "O2@taste")).toHaveLength(2);
  });

  test("the follow-up is a job of its own that waited for the rye, and skipped the step that is only for orders", () => {
    expect(task("FU1")).toMatchObject({ type: "followup", after: "O2", refs: { "found by": "O2", finding: "Trial rye with less molasses" } });
    expect(visited("FU1")).toEqual(["check-order", "bake", "cool", "taste", "hand-over"]);
    expect(task("FU1").history[0]!.note).toContain("skipped");
    const order = board.assignments.map((each) => each.task);
    expect(order.indexOf("FU1")).toBeGreaterThan(order.lastIndexOf("O2"));
  });

  test("the cookies were held after the oven failed twice, and went on once a person released them", () => {
    expect(board.assignments.filter((each) => each.task === "O3" && each.step === "bake").map((each) => each.fhir.status)).toEqual(["failed", "failed", "completed"]);
    expect(task("O3").heldBecause).toBeUndefined();
    expect(board.notes).toContainEqual({ task: "O3", by: "the shop owner", atIso: expect.any(String), text: "The oven is fixed; carry on." });
    expect(said.some((line) => line.includes("HELD") && line.includes("bake failed 2 times in a row"))).toBe(true);
    expect(said.some((line) => line.includes("O3: released by the shop owner"))).toBe(true);
  });

  test("the cake waited for its customer, who ticked what only they could", () => {
    expect(task("O1").requirements).toMatchObject([
      { id: "R1", tickedBy: "worker", proof: "message piped as asked: Happy 7th Birthday, Sam" },
      { id: "R2", tickedBy: "customer", proof: "Phoned: Thursday at 4pm" },
    ]);
    expect(said.some((line) => line.includes("O1") && line.includes("customer has not ticked R2"))).toBe(true);
    expect(task("O1").history.at(-1)).toMatchObject({ step: "hand-over", move: "done", note: "customer ticked R2" });
  });

  test("each cooling waited for its own signal", () => {
    expect(signalled("cooled")).toEqual(["FU1", "O1", "O2", "O2-S1", "O3"]);
    expect(board.signals).toEqual({ O1: [], O2: [], O3: [], "O2-S1": [], FU1: [] });
    expect(visited("O1").slice(0, 3)).toEqual(["check-order", "bake", "cool"]);
  });

  test("every assignment was finished and looked at, none left open", () => {
    expect(board.assignments.every((each) => ["completed", "failed"].includes(each.fhir.status) && each.isAccepted)).toBe(true);
    expect(board.assignments.every((each) => each.fhir.owner.display === "bakery-hand" && each.fhir.requester.display === "board")).toBe(true);
  });

  test("it says what happened with each move", () => {
    expect(said.some((line) => line.includes("+ new spinoff O2-S1"))).toBe(true);
    expect(said.some((line) => line.includes("+ new followup FU1"))).toBe(true);
    expect(said.some((line) => line.includes("O2: taste -> hand-over"))).toBe(true);
    expect(said.at(-1)).toBe("  FU1 (followup): done");
  });

  test("it runs the same every time", () => {
    const again: string[] = [];
    run((line) => void again.push(line));
    expect(again).toEqual(said);
  });
});
