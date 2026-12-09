import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectToSessions, mergeSessionEntries, type RunnerEvent, type SessionEntry, type SessionSummary } from "../index";

// The real session runner, with a made-up note and question kind and a fake
// Claude (tests/fake/), checks the path the examples rely on and talos never
// uses: an output sent on its own lands in the conversation in its place, and a
// question is answered by id. No Claude, so it runs in make test.
const home = mkdtempSync(join(tmpdir(), "talos-main-path-"));
const work = join(home, "work");
mkdirSync(work);
const calls = connectToSessions({ home, runnerScript: new URL("./fake/fake-runner.ts", import.meta.url).pathname });

let entries: SessionEntry[] = [];
let latest: SessionSummary | undefined;
const onEvent = (event: RunnerEvent) => {
  if (event.type === "sessions") latest = event.sessions.find(({ sessionId }) => sessionId === "fake");
  if (event.type === "session-entries" && event.sessionId === "fake") entries = mergeSessionEntries(entries, event.entries, 500);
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
  "an output sent on its own lands in its place, and a question is answered by its id",
  async () => {
    expect(await calls.start("fake", "work", work)).toEqual({ ok: true });
    await waitUntil(() => latest?.state === "idle", "the session to be ready");

    expect(await calls.send("fake", "go")).toEqual({ ok: true });
    await waitUntil(() => (latest?.openOutputs.length ?? 0) > 0 && entries.some(({ kind }) => kind === "output"), "the note and the question");

    // The text, then the note in its call's place, then the question; the
    // structured calls themselves aren't shown.
    expect(entries.map((entry) => (entry.kind === "output" ? `${entry.outputKind}` : entry.kind))).toEqual(["prompt", "text", "note", "question"]);
    const question = latest!.openOutputs[0]!;
    expect(question).toMatchObject({ kind: "question", fields: { question: "Which one?", choices: ["A", "B"] } });

    expect(await calls.answer("fake", question.id, 1)).toEqual({ ok: true });
    expect(await calls.answer("fake", question.id, 0)).toMatchObject({ ok: false, code: "closed" });
    await waitUntil(() => entries.some((entry) => entry.kind === "prompt" && entry.text === `Answer to ${question.id}: B`), "the answer to be typed");
    await waitUntil(() => latest?.openOutputs.length === 0 && latest.state === "idle", "the question to close");

    expect(await calls.answer("fake", question.id, 0)).toMatchObject({ ok: false, code: "closed" });
    expect(await calls.stop("nobody")).toMatchObject({ ok: false, code: "no-such-session" });
  },
  30_000,
);

test("a session's name is shown, starts as its id unless given, and changes without its id", async () => {
  const id = "4b8c1f0e-2d3a-4c5b-9e6f-0a1b2c3d4e5f";
  let named: SessionSummary | undefined;
  calls.follow((event) => {
    if (event.type === "sessions") named = event.sessions.find(({ sessionId }) => sessionId === id);
  });
  expect(await calls.start(id, "work", work, { name: "Fix login @ home" })).toEqual({ ok: true });
  await waitUntil(() => named?.name === "Fix login @ home", "the name");
  expect(latest?.name).toBe("fake");

  expect(await calls.rename(id, "Fix login, again")).toEqual({ ok: true });
  await waitUntil(() => named?.name === "Fix login, again", "the new name");
  expect(named?.sessionId).toBe(id);
  for (const bad of ["", " padded ", "two\nlines", "evil\u202egnp", "zero\u200bwidth", "line\u2028sep", "para\u2029sep"]) {
    await expect(calls.rename(id, bad)).rejects.toThrow("expected a name");
  }
  expect(await calls.rename("not-running", "x")).toMatchObject({ ok: false });
  await calls.stop(id);
});

test("a rename sent while the session is still starting waits for it, and takes", async () => {
  const slow = join(home, "slow-rename");
  mkdirSync(slow);
  let named: SessionSummary | undefined;
  calls.follow((event) => {
    if (event.type === "sessions") named = event.sessions.find(({ sessionId }) => sessionId === "slow-rename");
  });
  // Its folder check takes half a second, so the rename comes before it's held.
  const starting = calls.start("slow-rename", "slow-rename", slow);
  await Bun.sleep(100);
  expect(await calls.rename("slow-rename", "Renamed early")).toEqual({ ok: true });
  expect(await starting).toEqual({ ok: true });
  await waitUntil(() => named?.name === "Renamed early", "the new name");
  await calls.stop("slow-rename");
});

test("a message of only control characters is turned down, as an empty one is", async () => {
  await expect(calls.send("fake", "\u0007")).rejects.toThrow("expected text or images");
  await expect(calls.send("fake", " \u0007\u001b ")).rejects.toThrow("expected text or images");
});
