import { expect, test } from "bun:test";
import { LIMITS, isProgressOld, overallProgress, progressOf, progressPercent, readProgressReport, type LoopRun, type LoopShown } from "../../index";

const BAR = { label: "Level 2", done: 36, doing: 20, total: 66 };
const REPORT = { bars: [BAR], counts: [{ label: "waiting", count: 3 }], notes: [{ label: "Next", text: "Merge it" }] };

test("a report is read whole; counts, notes and what's being worked on can be left out", () => {
  expect(readProgressReport({ ...REPORT, extra: 1 })).toEqual(REPORT);
  expect(readProgressReport({ bars: [{ label: "L1", done: 0, total: 1 }] })).toEqual({ bars: [{ label: "L1", done: 0, doing: 0, total: 1 }], counts: [], notes: [] });
});

test.each([
  ["no bars", { bars: [] }],
  ["too many bars", { bars: Array(LIMITS.maxProgressBars + 1).fill(BAR) }],
  ["one bad bar among good ones", { bars: [BAR, { ...BAR, total: 0 }] }],
  ["more than its total", { bars: [{ ...BAR, doing: 31 }] }],
  ["less than none", { bars: [{ ...BAR, done: -1 }] }],
  ["part of one", { bars: [{ ...BAR, done: 1.5 }] }],
  ["a number as text", { bars: [{ ...BAR, done: "36" }] }],
  ["a blank label", { bars: [{ ...BAR, label: " " }] }],
  ["a label that's too long", { bars: [{ ...BAR, label: "x".repeat(LIMITS.maxProgressLabelLength + 1) }] }],
  ["a bad count", { bars: [BAR], counts: [{ label: "waiting", count: -1 }] }],
  ["too many notes", { bars: [BAR], notes: Array(LIMITS.maxProgressItems + 1).fill({ label: "Did", text: "x" }) }],
  ["a note that's too long", { bars: [BAR], notes: [{ label: "Did", text: "x".repeat(LIMITS.maxProgressNoteLength + 1) }] }],
])("a report that's wrong anywhere isn't shown: %s", (_name, report) => {
  expect(readProgressReport(report)).toBeNull();
});

test("the percent is 100 only once it's all done, and 0 only while none is", () => {
  const percents = [[79, 79], [36, 66], [4, 66], [0, 66], [1, 1000], [999, 1000]].map(([done, total]) => progressPercent({ done: done!, total: total! }));
  expect(percents).toEqual([100, 55, 6, 0, 1, 99]);
});

test("the overall bar adds the bars up", () => {
  expect(overallProgress([BAR, { label: "L1", done: 79, doing: 0, total: 79 }])).toEqual({ done: 115, doing: 20, total: 145 });
});

test("a session's newest report is read with its id and time, and a bad one isn't", () => {
  expect(progressOf({ latestOutputs: { progress: { id: "p1", atMs: 5, fields: REPORT } } })).toEqual({ ...REPORT, id: "p1", atMs: 5 });
  expect(progressOf({ latestOutputs: { progress: { id: "p1", atMs: 5, fields: { bars: [] } } } })).toBeNull();
  expect(progressOf({})).toBeNull();
});

test("a report is old once a later run of the loop has ended without one", () => {
  const loopWith = (...recentRuns: LoopRun[]) => ({ recentRuns }) as LoopShown;
  const sent = (atMs: number): LoopRun => ({ atMs, outcome: "sent" });
  const report = { atMs: 100 };
  expect(isProgressOld(report, loopWith(sent(50), sent(200)), "idle")).toBe(true);
  expect(isProgressOld(report, loopWith(sent(200)), "working")).toBe(false);
  expect(isProgressOld(report, loopWith(sent(50), { atMs: 200, outcome: "skipped", reason: "busy" }), "idle")).toBe(false);
  expect(isProgressOld(report, undefined, "idle")).toBe(false);
});
