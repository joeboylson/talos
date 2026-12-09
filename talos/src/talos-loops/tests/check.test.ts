import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeClock } from "../examples/kit/clock";
import { checkLoops, openLoopStore, repeatChecks, type Readiness, type RunResult } from "../index";

const root = mkdtempSync(join(tmpdir(), "talos-loops-check-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const at = (text: string): number => new Date(text).getTime();
const START = at("2026-06-10T10:00:30");
const readJob = (value: unknown): string | null => (typeof value === "string" ? value : null);
const storeIn = (name: string) => openLoopStore({ folder: join(root, name), readJob });
const loop = (name: string) => ({ name, job: `job of ${name}`, schedule: "*/10 * * * *", limit: { runs: 2 }, startedAtMs: START });

describe("checkLoops", () => {
  test("runs what's due and ready, skips what's busy, removes what's gone, and keeps the history", async () => {
    const store = storeIn("mixed");
    await Promise.all(["ready", "busy", "gone"].map((name) => store.save(loop(name))));
    const ran: string[] = [];
    const reports = await checkLoops({
      store,
      lastCheckMs: at("2026-06-10T10:09:55"),
      nowMs: at("2026-06-10T10:10:05"),
      canRun: (name): Readiness => (name === "ready" ? "ready" : name === "busy" ? "busy" : "gone"),
      run: async ({ job }) => (ran.push(job), "ran"),
    });
    const nowMs = at("2026-06-10T10:10:05");
    expect(ran).toEqual(["job of ready"]);
    expect(reports).toContainEqual({ name: "ready", runs: [{ atMs: nowMs, outcome: "ran" }] });
    expect(reports).toContainEqual({ name: "busy", runs: [{ atMs: nowMs, outcome: "skipped", reason: "busy" }] });
    expect(reports).toContainEqual({ name: "gone", isGone: true });
    expect((await store.names()).sort()).toEqual(["busy", "ready"]);
    expect(await store.readHistory("ready")).toEqual([{ atMs: nowMs, outcome: "ran" }]);
  });

  test("a run that couldn't go is recorded as why, and doesn't count toward the limit", async () => {
    const store = storeIn("refused");
    await store.save({ ...loop("one"), limit: { runs: 1 } });
    const check = (result: RunResult, nowMs: number) =>
      checkLoops({ store, lastCheckMs: nowMs - 10_000, nowMs, canRun: () => "ready", run: async () => result });
    expect(await check("unreadable", at("2026-06-10T10:10:05"))).toEqual([{ name: "one", runs: [{ atMs: at("2026-06-10T10:10:05"), outcome: "skipped", reason: "unreadable" }] }]);
    expect(await check("busy", at("2026-06-10T10:20:05"))).toEqual([{ name: "one", runs: [{ atMs: at("2026-06-10T10:20:05"), outcome: "skipped", reason: "busy" }] }]);
    const last = await check("ran", at("2026-06-10T10:30:05"));
    expect(last).toEqual([{ name: "one", runs: [{ atMs: at("2026-06-10T10:30:05"), outcome: "ran" }, { atMs: at("2026-06-10T10:30:05"), outcome: "ended" }] }]);
  });

  test("one loop's failure comes back as its error; the others still run", async () => {
    const store = storeIn("failing");
    await Promise.all(["fine", "broken"].map((name) => store.save(loop(name))));
    const reports = await checkLoops({
      store,
      lastCheckMs: at("2026-06-10T10:09:55"),
      nowMs: at("2026-06-10T10:10:05"),
      canRun: () => "ready",
      run: async ({ name }) => {
        if (name === "broken") throw new Error("the printer caught fire");
        return "ran";
      },
    });
    expect(reports).toContainEqual({ name: "broken", error: new Error("the printer caught fire") });
    expect(reports).toContainEqual({ name: "fine", runs: [{ atMs: at("2026-06-10T10:10:05"), outcome: "ran" }] });
    expect(await store.readHistory("broken")).toEqual([]);
  });
});

describe("repeatChecks", () => {
  test("checks every so often, each from the last check's time, until stopped", async () => {
    const { clock, runUntil } = fakeClock(1000);
    const checks: [number, number][] = [];
    const repeating = repeatChecks({ everyMs: 100, clock, check: async (lastMs, nowMs) => void checks.push([lastMs, nowMs]) });
    await runUntil(1350);
    expect(checks).toEqual([[1000, 1100], [1100, 1200], [1200, 1300]]);
    repeating.stop();
    await runUntil(2000);
    expect(checks.length).toBe(3);
  });

  test("after a sleep, the next check covers the whole gap", async () => {
    const { clock, runUntil, sleep } = fakeClock(1000);
    const checks: [number, number][] = [];
    repeatChecks({ everyMs: 100, clock, check: async (lastMs, nowMs) => void checks.push([lastMs, nowMs]) });
    await runUntil(1100);
    sleep(5000);
    await runUntil(6100);
    expect(checks.slice(0, 2)).toEqual([[1000, 1100], [1100, 6100]]);
  });
});
