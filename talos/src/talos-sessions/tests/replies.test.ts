import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectToSessions, mergeSessionEntries, type SessionEntry, type SessionSummary } from "../index";

// Replies kept to their length, on the real session runner with the fake
// Claude. Its levels are 5, 10 and 20 words, then no limit.
const home = mkdtempSync(join(tmpdir(), "talos-replies-"));
const calls = connectToSessions({ home, runnerScript: new URL("./fake/fake-runner.ts", import.meta.url).pathname });
let entries: Record<string, SessionEntry[]> = {};

beforeAll(async () => {
  process.env.FAKE_REPLY_LENGTH = "1";
  await calls.ensureRunning();
  delete process.env.FAKE_REPLY_LENGTH;
  calls.follow((event) => {
    if (event.type === "session-entries") entries = { ...entries, [event.sessionName]: mergeSessionEntries(entries[event.sessionName] ?? [], event.entries, 500) };
  });
});
afterAll(async () => {
  await calls.stopRunner().catch(() => {});
  rmSync(home, { recursive: true, force: true });
});

const summaryOf = async (name: string): Promise<SessionSummary | undefined> => (await calls.sessions()).find(({ sessionName }) => sessionName === name);
const waitUntil = async (isDone: () => boolean | Promise<boolean>, what: string): Promise<void> => {
  const giveUpAt = Date.now() + 10_000;
  while (!(await isDone())) {
    if (Date.now() > giveUpAt) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(25);
  }
};
const startIn = async (name: string): Promise<string> => {
  mkdirSync(join(home, name));
  expect(await calls.start(name, name, join(home, name))).toEqual({ ok: true });
  await waitUntil(async () => (await summaryOf(name))?.state === "idle", "the session to be ready");
  return join(home, name);
};
// Each text as its first word and how many there are, and whether it's hidden.
const textsOf = (name: string) =>
  (entries[name] ?? []).flatMap((entry) => (entry.kind === "text" ? [`${entry.text.split(" ")[0]} x${entry.text.split(" ").length}${entry.isReplaced ? " hidden" : ""}`] : []));
const run = async (name: string, text: string): Promise<string[]> => {
  expect(await calls.send(name, text)).toEqual({ ok: true });
  const isStarted = () => (entries[name] ?? []).some((entry) => entry.kind === "prompt" && entry.text === text);
  await waitUntil(async () => isStarted() && (await summaryOf(name))?.state === "idle", text);
  await Bun.sleep(50);
  return textsOf(name);
};

test("a reply that fits is let through, and the session is told its level with each message", async () => {
  const folder = await startIn("fits");
  expect((await summaryOf("fits"))?.replyLevel).toBe(1);
  expect(await run("fits", "replies 5")).toEqual(["try1 x5"]);
  expect(await calls.setReplyLevel("fits", 2)).toEqual({ ok: true });
  expect(await run("fits", "replies 11")).toEqual(["try1 x5", "try1 x11"]);
  expect(readFileSync(join(folder, "context.log"), "utf8")).toBe("level 1\nlevel 2\n");
}, 20_000);

test("one that's too long is hidden once it's sent back, and only the reply that stands shows", async () => {
  await startIn("shorter");
  expect(await run("shorter", "replies 30 4")).toEqual(["try1 x30 hidden", "try2 x4"]);
}, 20_000);

test("each rewrite after the first gets more room, up to no limit", async () => {
  await startIn("too-long");
  expect(await run("too-long", "replies 50 50 50 50 50")).toEqual(["try1 x50 hidden", "try2 x50 hidden", "try3 x50 hidden", "try4 x50"]);
  await startIn("next-up");
  expect(await run("next-up", "replies 30 9 1")).toEqual(["try1 x30 hidden", "try2 x9"]);
}, 20_000);

test.each([
  ["the turn fails", "replies 30 25 fail", ["try1 x30 hidden", "try2 x25"]],
  ["the rewrite is empty", "replies 30 none", ["try1 x30"]],
])("the last reply comes back if %s", async (name, message, shown) => {
  const sessionName = name.replaceAll(" ", "-");
  await startIn(sessionName);
  expect(await run(sessionName, message)).toEqual(shown);
}, 20_000);

test("the last reply comes back if its rewrite is interrupted, and the next turn starts afresh", async () => {
  await startIn("stopped");
  expect(await calls.send("stopped", "replies 30 wait")).toEqual({ ok: true });
  await waitUntil(() => textsOf("stopped").includes("try1 x30 hidden"), "the reply to be hidden");
  await Bun.sleep(100);
  expect(await calls.interrupt("stopped")).toEqual({ ok: true });
  await waitUntil(() => textsOf("stopped").includes("try1 x30"), "it to come back");
  expect(await run("stopped", "replies 9 5")).toEqual(["try1 x30", "try1 x9 hidden", "try2 x5"]);
}, 20_000);

test("what's said before a tool stays", async () => {
  await startIn("tools");
  expect(await run("tools", "tool-replies 30 4")).toEqual(["Looking x2", "try1 x30 hidden", "try2 x4"]);
}, 20_000);

test("a level has to be one of them, for a session that's running", async () => {
  await startIn("levels");
  for (const level of [0, 5, 1.5]) await expect(calls.setReplyLevel("levels", level)).rejects.toThrow();
  expect(await calls.setReplyLevel("nobody", 1)).toMatchObject({ ok: false, code: "no-such-session" });
  expect((await summaryOf("levels"))?.replyLevel).toBe(1);
}, 20_000);

test("a turn Claude starts on its own never hides the answer before it", async () => {
  await startIn("waking");
  expect(await calls.send("waking", "replies 30 4")).toEqual({ ok: true });
  await waitUntil(() => textsOf("waking").length === 4, "both turns");
  await waitUntil(async () => (await summaryOf("waking"))?.state === "idle", "the second to end");
  expect(textsOf("waking")).toEqual(["try1 x30 hidden", "try2 x4", "try1 x30 hidden", "try2 x4"]);
}, 20_000);
