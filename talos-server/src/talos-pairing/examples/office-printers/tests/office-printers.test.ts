import { expect, test } from "bun:test";
import { runOffice } from "../office";
import { describeStart } from "../view";

const PRINTERS = [
  { name: "a1", network: "a" },
  { name: "a2", network: "a" },
  { name: "a3", network: "a" },
  { name: "b1", network: "b" },
  { name: "b2", network: "b" },
  { name: "c1", network: "c" },
];

test("a line says why a printer was turned away", () => {
  expect(describeStart({ name: "Mail room", network: "basement" }, { ok: false, reason: "too-many-waiting" })).toContain("as many waiting as it takes");
});

test("one network can't hold more than its share, the office can't hold more than its cap, and both free up as codes run out", async () => {
  const run = await runOffice(PRINTERS, () => {});
  expect(run.firstRound.map((outcome) => (outcome.ok ? "code" : outcome.reason))).toEqual([
    "code",
    "code",
    "too-many-from-source",
    "code",
    "code",
    "too-many-waiting",
  ]);
  expect(run.secondRound.every((outcome) => outcome.ok)).toBe(true);
  expect(run.joined).toEqual(["a3", "c1"]);
});
