import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectToSessions, type RunnerEvent, type SessionSummary } from "../index";

// What a session's Claude Code reports about its usage limits reaches the
// program, through the real session runner and the fake Claude.
const home = mkdtempSync(join(tmpdir(), "talos-usage-limits-"));
const work = join(home, "work");
mkdirSync(work);
const calls = connectToSessions({ home, runnerScript: new URL("./fake/fake-runner.ts", import.meta.url).pathname });

const usageEvents: Extract<RunnerEvent, { type: "usage-limits" }>[] = [];
const latest = new Map<string, SessionSummary>();
const onEvent = (event: RunnerEvent) => {
  if (event.type === "sessions") event.sessions.forEach((session) => latest.set(session.sessionId, session));
  if (event.type === "usage-limits") usageEvents.push(event);
};

const waitUntil = async (isDone: () => boolean, what: string, ms = 10_000): Promise<void> => {
  const giveUpAt = Date.now() + ms;
  while (!isDone()) {
    if (Date.now() > giveUpAt) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(50);
  }
};

beforeAll(async () => {
  await calls.ensureRunning();
  calls.follow(onEvent);
});
afterAll(async () => {
  await calls.stopRunner().catch(() => {});
  rmSync(home, { recursive: true, force: true });
});

test(
  "a session's rate_limit_event comes out as usage limits for that session",
  async () => {
    expect(await calls.start("busy", "work", work)).toEqual({ ok: true });
    await waitUntil(() => latest.get("busy")?.state === "idle", "the session to be ready");
    expect(await calls.send("busy", "usage 15 73")).toEqual({ ok: true });
    await waitUntil(() => usageEvents.length > 0, "the usage limits");
    expect(usageEvents).toEqual([
      { type: "usage-limits", sessionId: "busy", limits: { five_hour: { percent: 15, resetsAtMs: 1796855400000 }, seven_day: { percent: 73, resetsAtMs: 1796922000000 } } },
    ]);
  },
  30_000,
);
