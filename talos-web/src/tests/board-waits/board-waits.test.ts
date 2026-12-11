import { expect, test } from "bun:test";
import { readClaim, showWaits } from "../../board-waits";

test("each wait is said short, sub-tasks as one count, and owners once", () => {
  expect(
    showWaits([
      "sub-task T4 is not done",
      "sub-task T5 is not done",
      "signal go-ahead has not arrived",
      "product has not ticked R1",
      "product has not ticked R2",
      "question q3 blocks shipping: which plan?",
      "earlier sibling T2 is not done",
      "task T1 is not done",
    ]),
  ).toEqual([
    { kind: "sub-tasks", label: "2" },
    { kind: "signal", label: "go-ahead" },
    { kind: "person", label: "product" },
    { kind: "question", label: "q3" },
    { kind: "task", label: "T2" },
    { kind: "task", label: "T1" },
  ]);
});

test("a wait it doesn't know is shown whole", () => {
  expect(showWaits(["something new"])).toEqual([{ kind: "other", label: "something new" }]);
  expect(showWaits([])).toEqual([]);
});

test("a claim says whether a manager or a machine has it", () => {
  expect(readClaim("manager:triage")).toEqual({ isManager: true, name: "triage" });
  expect(readClaim("atlas")).toEqual({ isManager: false, name: "atlas" });
});
