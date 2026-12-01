import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectToSessions, mergeSessionEntries, type RunnerEvent, type SessionEntry, type SessionSummary } from "../index";

// Answers and asks meeting in one session, on the real session runner with the
// fake Claude (tests/fake/). Each thing talos sends must start a turn of its
// own: the fake Claude saves a "BUSY" line for a message sent into a running turn,
// and a "DENIED" line for a tool talos turned down.
const home = mkdtempSync(join(tmpdir(), "talos-answers-asks-"));
const calls = connectToSessions({ home, runnerScript: new URL("./fake/fake-runner.ts", import.meta.url).pathname });

const entries: Record<string, SessionEntry[]> = {};
const latest: Record<string, SessionSummary> = {};
const onEvent = (event: RunnerEvent) => {
  if (event.type === "sessions") event.sessions.forEach((session) => (latest[session.sessionName] = session));
  if (event.type === "session-entries") entries[event.sessionName] = mergeSessionEntries(entries[event.sessionName] ?? [], event.entries, 500);
};

const waitUntil = async (isDone: () => boolean, what: string, ms = 10_000): Promise<void> => {
  const giveUpAt = Date.now() + ms;
  while (!isDone()) {
    if (Date.now() > giveUpAt) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(50);
  }
};

const userTexts = (name: string) => (entries[name] ?? []).flatMap((entry) => (entry.kind === "prompt" ? [entry.text] : []));
const texts = (name: string) => (entries[name] ?? []).flatMap((entry) => (entry.kind === "prompt" || entry.kind === "text" ? [entry.text] : []));
const prompts = (name: string) => (entries[name] ?? []).flatMap((entry) => (entry.kind === "prompt" ? [entry.text] : []));
const isSettled = (name: string) => latest[name]?.state !== "working";

const startWithQuestions = async (name: string, message: string, count: number) => {
  const work = join(home, name);
  mkdirSync(work);
  expect(await calls.start(name, name, work)).toEqual({ ok: true });
  await waitUntil(() => latest[name]?.state === "idle", "the session to be ready");
  expect(await calls.send(name, message)).toEqual({ ok: true });
  await waitUntil(() => latest[name]?.openOutputs.length === count && latest[name]?.state === "needs-you", "the questions");
  return latest[name]!.openOutputs;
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
  "two answers clicked together go in one turn after the other",
  async () => {
    const [first, second] = await startWithQuestions("two", "go2", 2);
    expect(await Promise.all([calls.answer("two", first!.id, 0), calls.answer("two", second!.id, 1)])).toEqual([{ ok: true }, { ok: true }]);
    await waitUntil(() => prompts("two").length === 3 && latest.two?.openOutputs.length === 0 && isSettled("two"), "both answers");
    expect(prompts("two")).toEqual(["go2", `Answer to ${first!.id}: A`, `Answer to ${second!.id}: D`]);
    expect(texts("two").filter((text) => /^(BUSY|DENIED)/.test(text))).toEqual([]);
  },
  30_000,
);

test(
  "an answer clicked just after a status ask waits for the asked-for turn to end",
  async () => {
    const [question] = await startWithQuestions("ask-then-answer", "go", 1);
    expect(await calls.ask("ask-then-answer", "status")).toEqual({ ok: true });
    expect(await calls.answer("ask-then-answer", question!.id, 1)).toEqual({ ok: true });
    await waitUntil(() => prompts("ask-then-answer").length === 3 && isSettled("ask-then-answer"), "the request and the answer");
    expect(prompts("ask-then-answer")).toEqual(["go", "please send status", `Answer to ${question!.id}: B`]);
    expect(latest["ask-then-answer"]?.asks.status).toMatchObject({ state: "answered", latest: { text: "all good" } });
    expect(texts("ask-then-answer").filter((text) => /^(BUSY|DENIED)/.test(text))).toEqual([]);
  },
  30_000,
);

test(
  "a status ask doesn't close a question that's waiting for an answer",
  async () => {
    const [question] = await startWithQuestions("ask-only", "go", 1);
    expect(await calls.ask("ask-only", "status")).toEqual({ ok: true });
    await waitUntil(() => latest["ask-only"]?.asks.status?.state === "answered" && isSettled("ask-only"), "the status");
    expect(latest["ask-only"]?.openOutputs.map(({ id }) => id)).toEqual([question!.id]);
    expect(await calls.answer("ask-only", question!.id, 0)).toEqual({ ok: true });
  },
  30_000,
);

test(
  "while a status is asked for, the session's other tools are denied, and allowed again once it's over",
  async () => {
    const name = "nosy";
    mkdirSync(join(home, name));
    expect(await calls.start(name, name, join(home, name))).toEqual({ ok: true });
    await waitUntil(() => latest[name]?.state === "idle", "the session to be ready");
    expect(await calls.ask(name, "status")).toEqual({ ok: true });
    await waitUntil(() => latest[name]?.asks.status?.state === "answered" && latest[name]?.state === "idle", "the status");
    expect(texts(name).filter((text) => text.startsWith("DENIED"))).toEqual(["DENIED Bash"]);
    // A normal turn that runs Bash ("Answer to" in the fake) isn't held back.
    expect(await calls.send(name, "Answer to nothing")).toEqual({ ok: true });
    await waitUntil(() => userTexts(name).includes("Answer to nothing") && latest[name]?.state === "idle", "the normal turn");
    await Bun.sleep(300);
    expect(texts(name).filter((text) => text.startsWith("DENIED"))).toEqual(["DENIED Bash"]);
  },
  30_000,
);

// talos sets the session working as it sends the answer.
const answerGoingIn = async (name: string) => waitUntil(() => latest[name]?.state === "working", "talos to send the answer", 10_000);

test(
  "a message sent while talos sends an answer waits for it, so the answer has its own turn",
  async () => {
    const [question] = await startWithQuestions("send-during", "go", 1);
    expect(await calls.answer("send-during", question!.id, 0)).toEqual({ ok: true });
    await answerGoingIn("send-during");
    expect(await calls.send("send-during", "from the page")).toEqual({ ok: true });
    await waitUntil(() => prompts("send-during").includes("from the page"), "the message");
    expect(texts("send-during").filter((text) => text.startsWith("BUSY Answer to"))).toEqual([]);
  },
  30_000,
);

// A question, then a permission question in the same turn: the answer is held.
const answerPrompt = (name: string, isAllowed: boolean) => calls.answerPermission(name, latest[name]!.permissionAsks![0]!.id, isAllowed);
const atPrompt = async (name: string) => {
  const work = join(home, name);
  mkdirSync(work);
  expect(await calls.start(name, name, work)).toEqual({ ok: true });
  await waitUntil(() => latest[name]?.state === "idle", "the session to be ready");
  expect(await calls.send(name, "go-prompt")).toEqual({ ok: true });
  await waitUntil(() => latest[name]?.openOutputs.length === 1 && latest[name]?.state === "needs-you", "the question and the prompt");
  return latest[name]!.openOutputs[0]!;
};

test(
  "denying a permission prompt from the page lets the turn end, so the answer held during it goes in",
  async () => {
    const question = await atPrompt("refuse");
    expect(await calls.answer("refuse", question.id, 1)).toEqual({ ok: true });
    expect(await answerPrompt("refuse", false)).toEqual({ ok: true });
    await waitUntil(() => prompts("refuse").includes(`Answer to ${question.id}: B`), "the answer");
    expect(texts("refuse")).toContain("REFUSED");
  },
  30_000,
);

test(
  "approving a permission prompt from the page doesn't end an ask queued meanwhile",
  async () => {
    const question = await atPrompt("approve");
    expect(await calls.answer("approve", question.id, 0)).toEqual({ ok: true });
    expect(await calls.ask("approve", "status")).toEqual({ ok: true });
    expect(await answerPrompt("approve", true)).toEqual({ ok: true });
    await waitUntil(() => prompts("approve").includes(`Answer to ${question.id}: A`) && latest.approve?.asks.status?.state === "answered", "the answer and the status", 15_000);
    expect(texts("approve")).toContain("APPROVED");
  },
  40_000,
);

test(
  "a turn that ends on an API error is over, so a queued ask goes in",
  async () => {
    const name = "rate-limited";
    mkdirSync(join(home, name));
    expect(await calls.start(name, name, join(home, name))).toEqual({ ok: true });
    await waitUntil(() => latest[name]?.state === "idle", "the session to be ready");
    expect(await calls.send(name, "rate-limit")).toEqual({ ok: true });
    await waitUntil(() => latest[name]?.state === "working", "the turn to start");
    expect(await calls.ask(name, "status")).toEqual({ ok: true });
    await waitUntil(() => latest[name]?.asks.status?.state === "answered", "the status", 15_000);
  },
  30_000,
);

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test(
  "a message sent while a permission prompt shows waits for it, and goes in once its turn is over",
  async () => {
    await atPrompt("send-at-prompt");
    expect(latest["send-at-prompt"]?.isTurnOver).toBe(false);
    expect(await calls.send("send-at-prompt", "no wait, use git status")).toEqual({ ok: true });
    await Bun.sleep(1000);
    expect(texts("send-at-prompt")).not.toContain("APPROVED");
    expect(await answerPrompt("send-at-prompt", false)).toEqual({ ok: true });
    await waitUntil(() => texts("send-at-prompt").includes("REFUSED"), "the prompt to be answered");
    await waitUntil(() => userTexts("send-at-prompt").includes("no wait, use git status"), "the message to go in after");
  },
  30_000,
);

test(
  "an output is saved before it's taken; one that can't be, or takes too long, isn't taken; and the session's end is told",
  async () => {
    const work = join(home, "keeper");
    mkdirSync(work);
    expect(await calls.start("keeper", "keeper", work)).toEqual({ ok: true });
    await waitUntil(() => latest.keeper?.state === "idle", "the session to be ready");
    const kept = () => (entries.keeper ?? []).flatMap((entry) => (entry.kind === "output" ? [entry] : []));
    const denied = () => texts("keeper").filter((text) => text.startsWith("DENIED")).length;
    for (const [index, text] of ["refused", "broken", "stuck"].entries()) {
      expect(await calls.send("keeper", `keep ${text}`)).toEqual({ ok: true });
      await waitUntil(() => denied() === index + 1 && latest.keeper?.state === "idle", `${text} to be turned down`);
    }
    expect(kept()).toEqual([]);
    await calls.send("keeper", "keep this");
    await waitUntil(() => kept().length === 1, "the output");
    const log = () => readFileSync(join(home, "kept.log"), "utf8").split("\n").filter((line) => line.includes("keeper"));
    expect(log()).toEqual([`saved keeper ${kept()[0]!.entryId}`]);
    await calls.stop("keeper");
    await waitUntil(() => log().at(-1) === "ended keeper", "the end to be told");
  },
  30_000,
);

test(
  "the summary keeps the newest output of a kind that keeps it, over later turns, and never one turned down",
  async () => {
    const work = join(home, "latest");
    mkdirSync(work);
    expect(await calls.start("latest", "latest", work)).toEqual({ ok: true });
    await waitUntil(() => latest.latest?.state === "idle", "the session to be ready");
    const keptNow = async () => (await calls.sessions()).find(({ sessionName }) => sessionName === "latest")?.latestOutputs;
    const keep = async (text: string) => {
      expect(await calls.send("latest", `keep ${text}`)).toEqual({ ok: true });
      const giveUpAt = Date.now() + 5000;
      while ((await keptNow())?.kept?.fields.text !== text && Date.now() < giveUpAt) await Bun.sleep(50);
      return (await keptNow())?.kept;
    };
    const startedAtMs = Date.now();
    expect(await keep("first")).toMatchObject({ id: expect.any(String), fields: { text: "first" } });
    const kept = await keep("second");
    expect(kept).toMatchObject({ id: expect.any(String), fields: { text: "second" } });
    expect(kept!.atMs).toBeGreaterThanOrEqual(startedAtMs);
    expect(kept!.atMs).toBeLessThanOrEqual(Date.now());
    expect(await calls.send("latest", "keep refused")).toEqual({ ok: true });
    await waitUntil(() => texts("latest").some((text) => text.startsWith("DENIED")), "the refusal");
    expect(await calls.send("latest", "go")).toEqual({ ok: true });
    await waitUntil(() => latest.latest?.openOutputs.length === 1, "a later turn's question");
    expect(await keptNow()).toEqual({ kept: kept! });
  },
  20_000,
);
