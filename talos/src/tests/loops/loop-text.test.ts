import { expect, test } from "bun:test";
import type { Loop } from "../../loops/loop";
import { loopNoteAfter } from "../../loops/loop-text";
import type { LoopRun } from "../../talos-loops";

const NOW = new Date("2026-11-24T10:00:00").getTime();
const loop: Loop = { sessionId: "web", message: { text: "check the build" }, schedule: "0 * * * *", limit: { runs: 2 }, startedAtMs: NOW - 1 };
const sent: LoopRun = { atMs: NOW, outcome: "ran" };

test("no new run, no line", () => {
  expect(loopNoteAfter(loop, "web", [], [], NOW)).toBeNull();
  expect(loopNoteAfter(loop, "web", [sent], [sent], NOW)).toBeNull();
});

test("a new run gives the following due time", () => {
  expect(loopNoteAfter(loop, "web", [], [sent], NOW)).toBe("looping web: next run 2026-11-24 11:00");
  const skipped: LoopRun = { atMs: NOW, outcome: "skipped", reason: "busy" };
  expect(loopNoteAfter(loop, "web", [], [skipped], NOW)).toBe("looping web: next run 2026-11-24 11:00");
});

test("the last run says the loop reached its limit", () => {
  const history: LoopRun[] = [sent, sent, { atMs: NOW, outcome: "ended" }];
  expect(loopNoteAfter(loop, "web", [sent], history, NOW)).toBe("web's loop reached its limit");
});

test("a history that got shorter (the loop was stopped and started again) gives no line", () => {
  expect(loopNoteAfter(loop, "web", [sent, sent], [], NOW)).toBeNull();
});
