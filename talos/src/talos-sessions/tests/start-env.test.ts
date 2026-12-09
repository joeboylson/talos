import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectToSessions, mergeSessionEntries, type RunnerEvent, type SessionEntry, type SessionSummary } from "../index";
import { readSessionEnv } from "../client/runner-protocol";
import { LINK_ENV_KEYS } from "../link/link-protocol";

// Extra env for one session (like the login it runs on), through the real
// session runner and the fake Claude, which says what its env holds.
const home = mkdtempSync(join(tmpdir(), "talos-start-env-"));
const work = join(home, "work");
mkdirSync(work);
const calls = connectToSessions({ home, runnerScript: new URL("./fake/fake-runner.ts", import.meta.url).pathname });

const entriesBySession = new Map<string, SessionEntry[]>();
const latest = new Map<string, SessionSummary>();
const onEvent = (event: RunnerEvent) => {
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
