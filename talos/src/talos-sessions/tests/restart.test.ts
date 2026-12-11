import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectToSessions, mergeSessionEntries, type RunnerEvent, type SessionEntry, type SessionSummary } from "../index";

// Restarting a session on new env (like another login), through the real
// session runner and the fake Claude, which notes how each one started.
const home = mkdtempSync(join(tmpdir(), "talos-restart-"));
const calls = connectToSessions({ home, runnerScript: new URL("./fake/fake-runner.ts", import.meta.url).pathname });

const entriesBySession = new Map<string, SessionEntry[]>();
const latest = new Map<string, SessionSummary>();
const everListed = new Set<string>();
const droppedFromList = new Set<string>();
const failedRestarts: { sessionId: string; reason: string }[] = [];
const onEvent = (event: RunnerEvent) => {
  if (event.type === "restart-failed") failedRestarts.push({ sessionId: event.sessionId, reason: event.reason });
  if (event.type === "sessions") {
    const listed = new Set(event.sessions.map(({ sessionId }) => sessionId));
    everListed.forEach((sessionId) => !listed.has(sessionId) && droppedFromList.add(sessionId));
    event.sessions.forEach((session) => {
      latest.set(session.sessionId, session);
      everListed.add(session.sessionId);
    });
  }
  if (event.type === "session-entries") entriesBySession.set(event.sessionId, mergeSessionEntries(entriesBySession.get(event.sessionId) ?? [], event.entries, 500));
};

const waitUntil = async (isDone: () => boolean, what: string, ms = 15_000): Promise<void> => {
  const giveUpAt = Date.now() + ms;
  while (!isDone()) {
    if (Date.now() > giveUpAt) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(50);
  }
};

const folderFor = (name: string): string => {
  const folder = join(home, name);
  mkdirSync(folder);
  return folder;
};
const readLines = (file: string): string[] => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean) : []);
const startsOf = (folder: string) => readLines(join(folder, "starts.log"));
const hasText = (sessionId: string, text: string) => entriesBySession.get(sessionId)?.some((entry) => entry.kind === "text" && entry.text === text) ?? false;
const isIdle = (sessionId: string) => latest.get(sessionId)?.state === "idle";
const hasEnded = (sessionId: string) => readLines(join(home, "kept.log")).includes(`ended ${sessionId}`);

beforeAll(async () => {
  await calls.ensureRunning();
  calls.follow(onEvent);
});
afterAll(async () => {
  await calls.stopRunner().catch(() => {});
  rmSync(home, { recursive: true, force: true });
});

test(
  "an idle session restarts on its new env, carrying on its conversation; it keeps its id, name and entries, and never ends",
  async () => {
    const folder = folderFor("idle-work");
    expect(await calls.start("idle", "idle-work", folder, { name: "Idle one", env: { ACCOUNT_LOGIN: "first" } })).toEqual({ ok: true });
    await waitUntil(() => isIdle("idle"), "the session to be ready");
    await calls.send("idle", "env ACCOUNT_LOGIN");
    await waitUntil(() => hasText("idle", "ACCOUNT_LOGIN=first") && isIdle("idle"), "the first login");

    expect(await calls.restart("idle", { env: { ACCOUNT_LOGIN: "second" } })).toEqual({ ok: true });
    await waitUntil(() => startsOf(folder).length === 2 && isIdle("idle"), "the restart");
    const [started, restarted] = startsOf(folder);
    expect(started).toStartWith("--session-id ");
    expect(restarted).toBe(started!.replace("--session-id", "--resume"));
    expect(latest.get("idle")).toMatchObject({ sessionId: "idle", name: "Idle one", path: folder, state: "idle" });

    await calls.send("idle", "env ACCOUNT_LOGIN");
    await waitUntil(() => hasText("idle", "ACCOUNT_LOGIN=second"), "the new login");
    expect(hasText("idle", "ACCOUNT_LOGIN=first")).toBe(true);
    expect(droppedFromList.has("idle")).toBe(false);
    expect(hasEnded("idle")).toBe(false);
  },
  30_000,
);

test(
  "a restart asked mid-turn waits for the turn to end, uses the last env asked for, and what waited goes in after",
  async () => {
    const folder = folderFor("busy-work");
    await calls.start("busy", "busy-work", folder);
    await waitUntil(() => isIdle("busy"), "the session to be ready");
    await calls.send("busy", "long");
    await waitUntil(() => latest.get("busy")?.state === "working", "the long turn");
    await calls.send("busy", "env MARK");
    expect(await calls.restart("busy", { env: { MARK: "dropped" } })).toEqual({ ok: true });
    expect(await calls.restart("busy", { env: { MARK: "after" } })).toEqual({ ok: true });
    await Bun.sleep(300);
    expect(startsOf(folder)).toHaveLength(1);
    expect(latest.get("busy")?.waitingMessages).toHaveLength(1);

    await waitUntil(() => hasText("busy", "MARK=after"), "the waiting message, in the new Claude");
    // The long turn ran to its end before the restart.
    expect(hasText("busy", "done")).toBe(true);
    expect(startsOf(folder)).toHaveLength(2);
    expect(hasEnded("busy")).toBe(false);
  },
  30_000,
);

test(
  "after a /clear, a restart starts the cleared conversation under its new id, since nothing's saved in it yet",
  async () => {
    const folder = folderFor("clear-work");
    await calls.start("cleared", "clear-work", folder);
    await waitUntil(() => isIdle("cleared"), "the session to be ready");
    await calls.send("cleared", "/clear");
    await waitUntil(() => readFileSync(join(folder, "transcript.jsonl"), "utf8").includes("conversation_reset") && isIdle("cleared"), "the clear");
    await calls.restart("cleared", { env: {} });
    await waitUntil(() => startsOf(folder).length === 2 && isIdle("cleared"), "the restart");
    const [started, restarted] = startsOf(folder);
    expect(restarted).toStartWith("--session-id ");
    expect(restarted).not.toBe(started);
    expect(hasEnded("cleared")).toBe(false);
  },
  30_000,
);

test(
  "a session nothing was sent to restarts on another account under its own id, and is still listed",
  async () => {
    const folder = folderFor("unused-work");
    await calls.start("unused", "unused-work", folder, { env: { ACCOUNT_LOGIN: "first" } });
    await waitUntil(() => isIdle("unused"), "the session to be ready");
    expect(await calls.restart("unused", { env: { ACCOUNT_LOGIN: "second" } })).toEqual({ ok: true });
    await waitUntil(() => startsOf(folder).length === 2 && isIdle("unused"), "the restart");
    const [started, restarted] = startsOf(folder);
    expect(restarted).toBe(started);
    expect((await calls.sessions()).some(({ sessionId }) => sessionId === "unused")).toBe(true);
    await calls.send("unused", "env ACCOUNT_LOGIN");
    await waitUntil(() => hasText("unused", "ACCOUNT_LOGIN=second"), "the new login");
    expect(hasEnded("unused")).toBe(false);
    expect(failedRestarts.some(({ sessionId }) => sessionId === "unused")).toBe(false);
  },
  30_000,
);

test(
  "a restart whose new Claude Code fails to start keeps the session on its old env, and says so",
  async () => {
    const folder = folderFor("failing-restart-work");
    await calls.start("kept", "failing-restart-work", folder, { env: { ACCOUNT_LOGIN: "first" } });
    await waitUntil(() => isIdle("kept"), "the session to be ready");
    await calls.send("kept", "env ACCOUNT_LOGIN");
    await waitUntil(() => hasText("kept", "ACCOUNT_LOGIN=first") && isIdle("kept"), "the first login");

    expect(await calls.restart("kept", { env: { ACCOUNT_LOGIN: "second", FAKE_CLAUDE_FAILS_TO_START: "1" } })).toEqual({ ok: true });
    await waitUntil(() => startsOf(folder).length === 3 && isIdle("kept"), "the start again on the old env");
    expect(startsOf(folder).slice(1)).toEqual([startsOf(folder)[0]!.replace("--session-id", "--resume"), startsOf(folder)[0]!.replace("--session-id", "--resume")]);
    expect(failedRestarts).toContainEqual({ sessionId: "kept", reason: "its new Claude Code exited as it started" });
    expect(droppedFromList.has("kept")).toBe(false);
    expect(hasEnded("kept")).toBe(false);

    await calls.send("kept", "env ACCOUNT_LOGIN");
    await waitUntil(() => (entriesBySession.get("kept") ?? []).filter((entry) => entry.kind === "text" && entry.text === "ACCOUNT_LOGIN=first").length === 2, "the old login, again");
  },
  30_000,
);

test("a restart of a session that isn't there is refused; env that isn't names to strings is malformed", async () => {
  expect(await calls.restart("nobody", { env: {} })).toEqual({ ok: false, code: "no-such-session", reason: "no session nobody" });
  await expect(calls.restart("idle", { env: { "NOT A NAME": "x" } })).rejects.toThrow("400");
});

test(
  "a session stopped while a restart waits on its turn ends, even when the turn ends during the stop",
  async () => {
    // A stubborn Claude ignores the stop, so its long turn ends while the stop waits.
    const folder = folderFor("stubborn-restart");
    await calls.start("stopped", "stubborn-restart", folder);
    await waitUntil(() => isIdle("stopped"), "the session to be ready");
    await calls.send("stopped", "long");
    await waitUntil(() => latest.get("stopped")?.state === "working", "the long turn");
    expect(await calls.restart("stopped", { env: { MARK: "never" } })).toEqual({ ok: true });
    expect(await calls.stop("stopped")).toEqual({ ok: true });
    await Bun.sleep(500);
    expect(startsOf(folder)).toHaveLength(1);
    expect((await calls.sessions()).some(({ sessionId }) => sessionId === "stopped")).toBe(false);
  },
  30_000,
);
