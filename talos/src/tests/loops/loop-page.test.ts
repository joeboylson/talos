import { describe, expect, test } from "bun:test";
import { LIMITS, type LoopChange } from "talos-shared";
import type { LoopRun } from "../../talos-loops";
import type { Loop } from "../../loops/loop";
import { applyLoopChange, showLoop } from "../../loops/loop-page";

const HOUR_MS = 60 * 60 * 1000;
const NOW = new Date("2026-11-24T10:00:30").getTime();
const loop = (changes: Partial<Loop> = {}): Loop => ({ sessionId: "web", message: { text: "check the build" }, schedule: "0 * * * *", limit: { runs: 24 }, startedAtMs: NOW - HOUR_MS, ...changes });
const change = (changes: Partial<LoopChange> = {}): LoopChange => ({ action: "edit", schedule: "*/5 * * * *", limit: { runs: 5 }, ...changes });

describe("applyLoopChange", () => {
  test("a start makes a loop that counts from now", () => {
    expect(applyLoopChange(null, "web", change({ action: "start", message: { text: "go" } }), NOW)).toEqual(loop({ message: { text: "go" }, schedule: "*/5 * * * *", limit: { runs: 5 }, startedAtMs: NOW }));
  });

  test("an edit keeps its start, a restart counts from now, and both keep a file", () => {
    const fileLoop = loop({ message: { file: "/work/prompt.md" } });
    expect(applyLoopChange(fileLoop, "web", change(), NOW)).toEqual({ ...fileLoop, schedule: "*/5 * * * *", limit: { runs: 5 } });
    expect(applyLoopChange(fileLoop, "web", change({ action: "restart" }), NOW)).toEqual({ ...fileLoop, schedule: "*/5 * * * *", limit: { runs: 5 }, startedAtMs: NOW });
  });

  test("a file from the page is marked, so it's checked before every run", () => {
    expect(applyLoopChange(loop(), "web", change({ message: { file: "/code/prompt.md" } }), NOW)).toMatchObject({ message: { file: "/code/prompt.md", isFromPage: true } });
  });

  test("a change that can't be made says why", () => {
    const problemOf = (current: Loop | null, asked: LoopChange) => applyLoopChange(current, "web", asked, NOW);
    expect(problemOf(loop(), change({ action: "start", message: { text: "go" } }))).toEqual({ problem: "That session already has a loop" });
    expect(problemOf(null, change())).toEqual({ problem: "That session has no loop" });
    expect(problemOf(loop(), change({ message: { text: " " } }))).toEqual({ problem: "the loop's message is empty" });
    expect(problemOf(loop(), change({ schedule: "hourly" }))).toEqual({ problem: expect.stringContaining("isn't a cron schedule") });
    expect(problemOf(loop(), change({ limit: { runs: LIMITS.maxLoopRuns + 1 } }))).toEqual({ problem: expect.stringContaining("1 to 999") });
    expect(problemOf(loop(), change({ action: "restart", limit: { untilMs: NOW - 1 } }))).toEqual({ problem: expect.stringContaining("already past") });
  });
});

describe("showLoop", () => {
  test("shows the next run, the count and the latest runs", () => {
    const history: LoopRun[] = Array.from({ length: LIMITS.maxLoopRunsShown + 2 }, (_, index) => ({ atMs: NOW - 1000 + index, outcome: "ran" }));
    const shown = showLoop(loop(), history, NOW);
    expect(shown).toMatchObject({ sentRuns: history.length, hasEnded: false, nextRunMs: new Date("2026-11-24T11:00:00").getTime() });
    expect(shown.recentRuns).toEqual(history.slice(2).map(({ atMs }) => ({ atMs, outcome: "sent" })));
  });

  test("cuts a message too long to send, and says so", () => {
    const long = "x".repeat(LIMITS.maxLoopTextLength + 1);
    expect(showLoop(loop({ message: { text: long } }), [], NOW).message).toEqual({ text: long.slice(1), isCut: true });
  });
});
