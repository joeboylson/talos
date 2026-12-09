import { describe, expect, test } from "bun:test";
import { LIMITS, readLoopChange, readLoopShown, readSessionList } from "../../index";

const change = { action: "start", message: { text: "check the build" }, schedule: "0 * * * *", limit: { runs: 24 } };

describe("a loop change from the page", () => {
  test("can't pass its file off as one chosen on the machine", () => {
    const read = readLoopChange({ ...change, message: { file: "/code/prompt.md", isFromPage: false } });
    expect(read as unknown).toEqual({ ...change, message: { file: "/code/prompt.md" } });
  });

  test.each([
    [null],
    [{ ...change, action: "delete" }],
    [{ ...change, message: undefined }],
    [{ ...change, message: { file: "/".repeat(LIMITS.maxPathLength + 1) } }],
    [{ ...change, message: { text: "x".repeat(LIMITS.maxLoopTextLength + 1) } }],
    [{ ...change, schedule: "x".repeat(LIMITS.maxScheduleLength + 1) }],
    [{ ...change, limit: {} }],
    [{ ...change, limit: { runs: "24" } }],
  ])("drops a bad one %#", (value) => {
    expect(readLoopChange(value)).toBeNull();
  });
});

describe("a loop in a session's summary", () => {
  const loop = { message: { text: "hi" }, schedule: "0 * * * *", limit: { runs: 3 }, startedAtMs: 1, sentRuns: 1, hasEnded: false, nextRunMs: 5, recentRuns: [{ atMs: 2, outcome: "sent" }] };
  const summary = { sessionId: "s", name: "s", folderName: "f", path: "/f", state: "idle", asks: {}, openOutputs: [] };

  test("is kept, and a bad one is left off without losing the session", () => {
    expect(readSessionList([{ ...summary, loop }])?.[0]?.loop as unknown).toEqual(loop);
    expect(readSessionList([{ ...summary, loop: { ...loop, limit: null } }]) as unknown).toEqual([summary]);
  });

  test("keeps only the latest runs, and only ones it can read", () => {
    const runs = Array.from({ length: LIMITS.maxLoopRunsShown + 5 }, (_, atMs) => ({ atMs, outcome: "sent" }));
    expect(readLoopShown({ ...loop, recentRuns: [...runs, { atMs: 99, outcome: "made-up" }] })?.recentRuns).toHaveLength(LIMITS.maxLoopRunsShown - 1);
  });
});
