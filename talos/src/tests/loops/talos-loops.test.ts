import { expect, test } from "bun:test";
import { LIMITS } from "talos-shared";
import { LOOP_LIMITS } from "../../talos-loops";
import { toSharedRun } from "../../loops/loop";

// The page shows talos-shared's copy of the limits; talos-loops keeps them.
test("talos-shared's loop limits match talos-loops'", () => {
  expect({ maxRuns: LIMITS.maxLoopRuns, maxDays: LIMITS.maxLoopDays }).toEqual({ maxRuns: LOOP_LIMITS.maxRuns, maxDays: LOOP_LIMITS.maxDays });
});

test("each kind of run reads in talos's words", () => {
  expect(toSharedRun({ atMs: 1, outcome: "ran" })).toEqual({ atMs: 1, outcome: "sent" });
  expect(toSharedRun({ atMs: 1, outcome: "ended" })).toEqual({ atMs: 1, outcome: "ended" });
  expect(toSharedRun({ atMs: 1, outcome: "skipped", reason: "busy" })).toEqual({ atMs: 1, outcome: "skipped", reason: "busy" });
  expect(toSharedRun({ atMs: 1, outcome: "skipped", reason: "unreadable" })).toEqual({ atMs: 1, outcome: "skipped", reason: "unreadable-file" });
  expect(toSharedRun({ atMs: 1, outcome: "skipped", reason: "missed", missedRuns: 3 })).toEqual({ atMs: 1, outcome: "skipped", reason: "machine-off", missedRuns: 3 });
});
