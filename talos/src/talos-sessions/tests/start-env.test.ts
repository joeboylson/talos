import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectToSessions, mergeSessionEntries, type RunnerEvent, type SessionEntry, type SessionSummary } from "../index";
import { readLockedSession, readSessionEnv } from "../client/runner-protocol";
import { LINK_ENV_KEYS } from "../link/link-protocol";

// Extra env for one session (like the login it runs on), through the real
// session runner and the fake Claude, which says what its env holds.
const home = mkdtempSync(join(tmpdir(), "talos-start-env-"));
const work = join(home, "work");
mkdirSync(work);
const calls = connectToSessions({ home, runnerScript: new URL("./fake/fake-runner.ts", import.meta.url).pathname });

const entriesBySession = new Map<string, SessionEntry[]>();
const latest = new Map<string, SessionSummary>();
const latestList: SessionSummary[][] = [];
const onEvent = (event: RunnerEvent) => {
  if (event.type === "sessions") latestList.push(event.sessions);
  if (event.type === "sessions") event.sessions.forEach((session) => latest.set(session.sessionId, session));
  if (event.type === "session-entries") entriesBySession.set(event.sessionId, mergeSessionEntries(entriesBySession.get(event.sessionId) ?? [], event.entries, 500));
};

const waitUntil = async (isDone: () => boolean, what: string, ms = 10_000): Promise<void> => {
  const giveUpAt = Date.now() + ms;
  while (!isDone()) {
    if (Date.now() > giveUpAt) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(50);
  }
};

const said = (sessionId: string, name: string): Promise<string> => {
  const prefix = `${name}=`;
  const found = () => entriesBySession.get(sessionId)?.find((entry) => entry.kind === "text" && entry.text.startsWith(prefix));
  return calls
    .send(sessionId, `env ${name}`)
    .then(() => waitUntil(() => found() !== undefined, `${sessionId} to say ${name}`))
    .then(() => (found() as { text: string }).text.slice(prefix.length));
};

beforeAll(async () => {
  await calls.ensureRunning();
  calls.follow(onEvent);
});
afterAll(async () => {
  await calls.stopRunner().catch(() => {});
  rmSync(home, { recursive: true, force: true });
});

test("readSessionEnv takes names a shell takes, with string values", () => {
  expect(readSessionEnv(undefined)).toBeUndefined();
  expect(readSessionEnv({ LOGIN_TOKEN: "abc", _x1: "" })).toEqual({ LOGIN_TOKEN: "abc", _x1: "" });
  expect(readSessionEnv({ "1X": "a" })).toBeNull();
  expect(readSessionEnv({ "A=B": "a" })).toBeNull();
  expect(readSessionEnv({ A: 1 })).toBeNull();
  expect(readSessionEnv({ A: "a\0b" })).toBeNull();
  expect(readSessionEnv(["A"])).toBeNull();
});

test(
  "a session gets its own extra env; talos's own variables and Claude Code's marks are kept as they were",
  async () => {
    const extra = { ACCOUNT_LOGIN: "dummy-login", CLAUDECODE: "1", [LINK_ENV_KEYS.socket]: "/elsewhere" };
    expect(await calls.start("with-env", "work", work, { env: extra })).toEqual({ ok: true });
    expect(await calls.start("plain", "work", work)).toEqual({ ok: true });
    await waitUntil(() => latest.get("with-env")?.state === "idle" && latest.get("plain")?.state === "idle", "both sessions to be ready");

    expect(await said("with-env", "ACCOUNT_LOGIN")).toBe("dummy-login");
    expect(await said("with-env", "CLAUDECODE")).toBe("");
    expect(await said("with-env", LINK_ENV_KEYS.socket)).toBe(join(home, "runner-link.sock"));
    expect(await said("plain", "ACCOUNT_LOGIN")).toBe("");
  },
  30_000,
);

test("env that isn't names to strings is a malformed request, not a refusal", async () => {
  await expect(calls.start("bad-env", "work", work, { env: { "NOT A NAME": "x" } })).rejects.toThrow("400");
});

describe("a locked session", () => {
  const locked = { tools: ["Bash", "Read"], allowedTools: ["Bash(echo:*)"], settings: { permissions: { deny: ["Agent"] }, disableAllHooks: true }, env: { OWN_TOKEN: "own-secret-value" } };
  const valueAfter = (args: string[], flag: string): string | undefined => args[args.indexOf(flag) + 1];

  test("readLockedSession takes tool lists, settings and env, and turns down anything else", () => {
    expect(readLockedSession(undefined)).toBeUndefined();
    expect(readLockedSession({ ...locked, stopAfterMs: 1000, model: "haiku" })).toEqual({ ...locked, stopAfterMs: 1000, model: "haiku" });
    expect(readLockedSession({ ...locked, tools: ["Bash,Write"] })).toBeNull();
    expect(readLockedSession({ ...locked, env: undefined })).toBeNull();
    expect(readLockedSession({ ...locked, settings: [] })).toBeNull();
    expect(readLockedSession({ ...locked, stopAfterMs: -1 })).toBeNull();
  });

  test(
    "runs with only its tools, none of the machine's settings, nothing asked, its own env kept across a restart, and talos-sessions' own settings on top",
    async () => {
      expect(await calls.start("locked", "work", work, { locked })).toEqual({ ok: true });
      await waitUntil(() => latest.get("locked")?.state === "idle", "the locked session to be ready");
      const args = await (async () => {
        await calls.send("locked", "args");
        await waitUntil(() => entriesBySession.get("locked")?.some((entry) => entry.kind === "text" && entry.text.startsWith("ARGS=")) === true, "its args");
        const line = entriesBySession.get("locked")!.find((entry) => entry.kind === "text" && entry.text.startsWith("ARGS=")) as { text: string };
        return JSON.parse(line.text.slice("ARGS=".length)) as string[];
      })();
      expect(valueAfter(args, "--setting-sources")).toBe("");
      expect(args).toContain("--strict-mcp-config");
      expect(args).toContain("--restricted");
      expect(valueAfter(args, "--tools")).toBe("Bash,Read");
      expect(valueAfter(args, "--allowedTools")).toStartWith("Bash(echo:*),mcp__talos__");
      expect(valueAfter(args, "--permission-mode")).toBe("dontAsk");
      const settings = JSON.parse(valueAfter(args, "--settings")!) as Record<string, unknown>;
      expect(settings).toMatchObject({ permissions: { deny: ["Agent"] }, disableAllHooks: false });
      expect(JSON.stringify(args)).not.toContain("own-secret-value");
      expect(await said("locked", "OWN_TOKEN")).toBe("own-secret-value");

      entriesBySession.delete("locked");
      expect(await calls.restart("locked", { env: { ACCOUNT_LOGIN: "other" } })).toEqual({ ok: true });
      await waitUntil(() => latest.get("locked")?.state === "idle", "the locked session to be back");
      expect(await said("locked", "OWN_TOKEN")).toBe("own-secret-value");
      expect(await said("locked", "ACCOUNT_LOGIN")).toBe("other");
      await calls.stop("locked");
    },
    30_000,
  );

  test(
    "is ended once its time is up",
    async () => {
      expect(await calls.start("timed", "work", work, { locked: { ...locked, stopAfterMs: 1500 } })).toEqual({ ok: true });
      await waitUntil(() => latest.has("timed"), "the timed session to start");
      await waitUntil(() => !(latestList.at(-1) ?? []).some((session) => session.sessionId === "timed"), "the timed session to end", 10_000);
    },
    15_000,
  );

  test(
    "is ended once its time is up even when the time comes mid-restart, and no new Claude Code starts",
    async () => {
      // A stubborn fake Claude ignores SIGTERM, so the restart waits 5 s for it,
      // and the 2.5 s time limit fires inside that wait.
      const folder = join(home, "stubborn-timed");
      mkdirSync(folder);
      expect(await calls.start("timed-restart", "stubborn-timed", folder, { locked: { ...locked, stopAfterMs: 2500 } })).toEqual({ ok: true });
      await waitUntil(() => latest.get("timed-restart")?.state === "idle", "the timed session to be ready");
      expect(await calls.restart("timed-restart", { env: { ACCOUNT_LOGIN: "other" } })).toEqual({ ok: true });
      await waitUntil(() => !(latestList.at(-1) ?? []).some((session) => session.sessionId === "timed-restart"), "the timed session to end", 15_000);
      await Bun.sleep(1000);
      expect((latestList.at(-1) ?? []).some((session) => session.sessionId === "timed-restart")).toBe(false);
    },
    25_000,
  );

  test("a lock that isn't one is a malformed request", async () => {
    await expect(calls.start("bad-lock", "work", work, { locked: { ...locked, tools: ["Bash,Write"] } })).rejects.toThrow("400");
  });
});
