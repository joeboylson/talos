import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectToSessions, COPIED_LIMITS, type RunnerEvent, type SessionSummary } from "../index";

// The real session runner and the fake Claude, which links as talos's mod does.
const home = mkdtempSync(join(tmpdir(), "talos-link-"));
// A mod quiet for 2 s counts as gone, so a test can see it.
process.env.FAKE_LINK_SILENCE_MS = "2000";
const calls = connectToSessions({ home, runnerScript: new URL("./fake/fake-runner.ts", import.meta.url).pathname });

let sessions: SessionSummary[] = [];
let notices: string[] = [];
let returned: { sessionId: string; text: string; requestId?: string }[] = [];
const onEvent = (event: RunnerEvent) => {
  if (event.type === "message-returned") returned = [...returned, { sessionId: event.sessionId, text: event.text, ...(event.requestId && { requestId: event.requestId }) }];
  if (event.type === "sessions") sessions = event.sessions;
  if (event.type === "notice") notices = [...notices, `${event.sessionId}: ${event.message}`];
};
const summaryOf = (sessionId: string) => sessions.find((session) => session.sessionId === sessionId);
const linkOf = (sessionId: string) => summaryOf(sessionId)?.link;
const stateOf = (sessionId: string) => summaryOf(sessionId)?.state;

const waitUntil = async (isDone: () => boolean, what: string, ms = 10_000): Promise<void> => {
  const giveUpAt = Date.now() + ms;
  while (!isDone()) {
    if (Date.now() > giveUpAt) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(50);
  }
};

const startIn = async (sessionId: string, folderName: string): Promise<string> => {
  const folder = join(home, folderName);
  mkdirSync(folder);
  expect(await calls.start(sessionId, folderName, folder)).toEqual({ ok: true });
  return folder;
};

beforeAll(async () => {
  await calls.ensureRunning();
  calls.follow(onEvent);
});
afterAll(async () => {
  await calls.stopRunner().catch(() => {});
  rmSync(home, { recursive: true, force: true });
});

test("a session's mod checks in and its link shows as up", async () => {
  await startIn("linked", "work");
  await waitUntil(() => linkOf("linked") === "linked", "the check-in");
});

test("a second check-in, from a mod that started over, loses the link", async () => {
  await startIn("relinked", "relink");
  await waitUntil(() => linkOf("relinked") === "lost", "the second check-in");
});

test("a session whose mod goes quiet shows its link lost, and still takes messages but not asks", async () => {
  await startIn("quiet", "quiet");
  await waitUntil(() => linkOf("quiet") === "linked", "the check-in");
  await waitUntil(() => linkOf("quiet") === "lost", "the link to be lost", 15_000);
  expect(sessions.some((session) => session.sessionId === "quiet")).toBe(true);
  expect(await calls.send("quiet", "hello")).toEqual({ ok: true });
  expect(await calls.ask("quiet", "status")).toMatchObject({ ok: false, code: "link-lost" });
}, 20_000);

test("a session that keeps sending word keeps its link", async () => {
  await startIn("chatty", "chatty");
  await waitUntil(() => linkOf("chatty") === "linked", "the check-in");
  await Bun.sleep(8_000);
  expect(linkOf("chatty")).toBe("linked");
}, 15_000);

test("a turn Claude Code starts on its own is marked as self-started while it runs", async () => {
  await startIn("waking", "waking");
  await waitUntil(() => stateOf("waking") === "idle", "the session to be ready");
  expect(await calls.send("waking", "wake-later")).toEqual({ ok: true });
  await waitUntil(() => summaryOf("waking")?.isSelfStarted === true && stateOf("waking") === "working", "the self-started turn");
  await waitUntil(() => stateOf("waking") === "idle" && summaryOf("waking")?.isSelfStarted === undefined, "it to end");
}, 20_000);

test("what talos sends while Claude Code runs a turn of its own waits for it, so only one send is ever queued in Claude Code", async () => {
  const folder = await startIn("queued", "queued");
  await waitUntil(() => stateOf("queued") === "idle", "the session to be ready");
  expect(await calls.send("queued", "wake-later")).toEqual({ ok: true });
  await waitUntil(() => stateOf("queued") === "working", "the first turn");
  expect(await calls.send("queued", "first-after")).toEqual({ ok: true });
  expect(await calls.send("queued", "second-after")).toEqual({ ok: true });
  const submits = () => (existsSync(join(folder, "submits.log")) ? readFileSync(join(folder, "submits.log"), "utf8") : "");
  await waitUntil(() => submits().includes("second-after"), "both to be sent", 15_000);
  expect(submits()).toContain("second-after behind 0");
}, 20_000);

test("interrupting a turn stops it, gives back what waited, and the next message goes in as sent", async () => {
  const folder = await startIn("interrupted", "interrupted");
  await waitUntil(() => stateOf("interrupted") === "idle", "the session to be ready");
  expect(await calls.interrupt("interrupted")).toMatchObject({ ok: false, code: "not-running" });
  expect(await calls.send("interrupted", "long")).toEqual({ ok: true });
  await waitUntil(() => stateOf("interrupted") === "working", "the long turn");
  expect(await calls.send("interrupted", "said meanwhile", [], "req-1")).toEqual({ ok: true });
  await waitUntil(() => summaryOf("interrupted")?.waitingMessages?.[0]?.text === "said meanwhile", "the message to be listed as waiting");
  expect(await calls.interrupt("interrupted")).toEqual({ ok: true });
  await waitUntil(() => returned.some(({ sessionId }) => sessionId === "interrupted"), "the message to come back");
  expect(returned.filter(({ sessionId }) => sessionId === "interrupted")).toEqual([{ sessionId: "interrupted", text: "said meanwhile", requestId: "req-1" }]);
  await waitUntil(() => stateOf("interrupted") === "idle" && summaryOf("interrupted")?.waitingMessages === undefined, "the turn to end");
  expect(await calls.send("interrupted", "what next")).toEqual({ ok: true });
  const transcript = () => readFileSync(join(folder, "transcript.jsonl"), "utf8");
  await waitUntil(() => transcript().includes("what next"), "the next message");
  expect(transcript()).toContain("[Request interrupted by user]");
  expect(transcript()).not.toContain("said meanwhile");
}, 20_000);

test("when Claude Code exits, what waited goes back to the page", async () => {
  const folder = await startIn("crashed", "crashed");
  await waitUntil(() => stateOf("crashed") === "idle", "the session to be ready");
  await calls.send("crashed", "long");
  await waitUntil(() => stateOf("crashed") === "working", "the long turn");
  await calls.send("crashed", "never sent", [], "req-2");
  await waitUntil(() => summaryOf("crashed")?.waitingMessages?.length === 1, "the message to wait");
  process.kill(Number(readFileSync(join(folder, "claude.pid"), "utf8")), "SIGKILL");
  await waitUntil(() => summaryOf("crashed") === undefined, "the session to end");
  expect(returned.filter(({ sessionId }) => sessionId === "crashed")).toEqual([{ sessionId: "crashed", text: "never sent", requestId: "req-2" }]);
});

const waitingIn = (name: string) => summaryOf(name)?.waitingMessages ?? [];
const submitsIn = (folder: string) => (existsSync(join(folder, "submits.log")) ? readFileSync(join(folder, "submits.log"), "utf8").trim().split("\n") : []);
const interruptsIn = (folder: string) => readFileSync(join(folder, "input.jsonl"), "utf8").split('"subtype":"interrupt"').length - 1;

test("sending a waiting message now stops the turn and sends it next, images and all; the others still wait, in order", async () => {
  const folder = await startIn("send-now", "send-now");
  await waitUntil(() => stateOf("send-now") === "idle", "the session to be ready");
  await calls.send("send-now", "long");
  await waitUntil(() => stateOf("send-now") === "working", "the long turn");
  await calls.send("send-now", "first");
  await calls.send("send-now", "second", [{ mediaType: "image/png", dataBase64: "aGk=" }]);
  await calls.send("send-now", "third");
  await waitUntil(() => waitingIn("send-now").length === 3, "all three to wait");
  const chosen = waitingIn("send-now").find(({ text }) => text === "second")!;
  // Twice, as from a double-click: still one interrupt and one message.
  const results = await Promise.all([calls.sendNow("send-now", chosen.id), calls.sendNow("send-now", chosen.id)]);
  expect(results[0]).toEqual({ ok: true });
  await waitUntil(() => submitsIn(folder).length === 4, "all to go in", 15_000);
  // "behind 0": each went in only once the turn before it was over.
  expect(submitsIn(folder)).toEqual(["long behind 0", "second behind 0", "first behind 0", "third behind 0"]);
  expect(interruptsIn(folder)).toBe(1);
  expect(returned.filter(({ sessionId }) => sessionId === "send-now")).toEqual([]);
  const input = readFileSync(join(folder, "input.jsonl"), "utf8").split("\n");
  expect(input.find((line) => line.includes('"second"'))).toContain("aGk=");
  expect(readFileSync(join(folder, "transcript.jsonl"), "utf8")).toContain("[Request interrupted by user]");
}, 25_000);

test("a message that already went in can't be sent now, and nothing is stopped", async () => {
  const folder = await startIn("sent-already", "sent-already");
  await waitUntil(() => stateOf("sent-already") === "idle", "the session to be ready");
  // Ends on its own after a second, and then the waiting message's turn starts.
  await calls.send("sent-already", "deaf");
  await waitUntil(() => stateOf("sent-already") === "working", "the first turn");
  await calls.send("sent-already", "long");
  await waitUntil(() => waitingIn("sent-already").length === 1, "the message to wait");
  const { id } = waitingIn("sent-already")[0]!;
  await waitUntil(() => submitsIn(folder).length === 2, "it to go in by itself");
  expect(await calls.sendNow("sent-already", id)).toMatchObject({ ok: false, code: "closed" });
  expect(await calls.sendNow("no-such", id)).toMatchObject({ ok: false, code: "no-such-session" });
  await Bun.sleep(300);
  expect(interruptsIn(folder)).toBe(0);
  expect(stateOf("sent-already")).toBe("working");
}, 20_000);

test("while a session starts, sending one now only puts it first", async () => {
  const folder = await startIn("late-now", "late-now");
  await calls.send("late-now", "first");
  await calls.send("late-now", "second");
  await waitUntil(() => waitingIn("late-now").length === 2, "both to wait");
  expect(await calls.sendNow("late-now", waitingIn("late-now")[1]!.id)).toEqual({ ok: true });
  await waitUntil(() => submitsIn(folder).length === 2, "both to go in", 15_000);
  expect(submitsIn(folder)).toEqual(["second behind 0", "first behind 0"]);
  expect(interruptsIn(folder)).toBe(0);
}, 20_000);

test("a very long waiting message is listed cut short with the rest, and goes in whole", async () => {
  const folder = await startIn("long-wait", "long-wait");
  await waitUntil(() => stateOf("long-wait") === "idle", "the session to be ready");
  await calls.send("long-wait", "long");
  await waitUntil(() => stateOf("long-wait") === "working", "the long turn");
  const pasted = "x".repeat(50_000);
  await calls.send("long-wait", "short");
  await calls.send("long-wait", pasted);
  await waitUntil(() => waitingIn("long-wait").length === 2, "both to be listed");
  expect(waitingIn("long-wait").map(({ text }) => text.length)).toEqual([5, 20_000]);
  expect(await calls.sendNow("long-wait", waitingIn("long-wait")[1]!.id)).toEqual({ ok: true });
  await waitUntil(() => submitsIn(folder).length >= 2, "it to go in");
  expect(submitsIn(folder)[1]).toBe(`${pasted} behind 0`);
}, 20_000);

test("an interrupt that comes too late (the turn ended on its own) changes nothing, and the next message goes in", async () => {
  const folder = await startIn("too-late", "too-late");
  await waitUntil(() => stateOf("too-late") === "idle", "the session to be ready");
  expect(await calls.send("too-late", "deaf")).toEqual({ ok: true });
  await waitUntil(() => stateOf("too-late") === "working", "the turn");
  expect(await calls.interrupt("too-late")).toEqual({ ok: true });
  await waitUntil(() => stateOf("too-late") === "idle", "the turn to end on its own");
  expect(await calls.send("too-late", "carry on")).toEqual({ ok: true });
  const transcript = () => readFileSync(join(folder, "transcript.jsonl"), "utf8");
  await waitUntil(() => transcript().includes("carry on"), "the next message");
}, 20_000);

test("a permission prompt is listed with what it asks, and the page's Allow answers it; a second answer is closed", async () => {
  const folder = await startIn("asking", "asking");
  await waitUntil(() => stateOf("asking") === "idle", "the session to be ready");
  expect(await calls.send("asking", "prompt")).toEqual({ ok: true });
  await waitUntil(() => (summaryOf("asking")?.permissionAsks?.length ?? 0) > 0, "the prompt to be listed");
  const [ask] = summaryOf("asking")!.permissionAsks!;
  expect(ask).toEqual({ id: expect.any(String), tool: "Bash", details: [{ name: "command", text: "ls" }] });
  expect(await calls.answerPermission("asking", ask!.id, true)).toEqual({ ok: true });
  await waitUntil(() => readFileSync(join(folder, "transcript.jsonl"), "utf8").includes("APPROVED"), "the prompt to be answered");
  await waitUntil(() => summaryOf("asking")?.permissionAsks === undefined, "the prompt to leave the list");
  expect(await calls.answerPermission("asking", ask!.id, true)).toMatchObject({ ok: false, code: "closed" });
}, 20_000);

test("the page's Deny says no to a prompt", async () => {
  const folder = await startIn("refusing", "refusing");
  await waitUntil(() => stateOf("refusing") === "idle", "the session to be ready");
  expect(await calls.send("refusing", "prompt")).toEqual({ ok: true });
  await waitUntil(() => (summaryOf("refusing")?.permissionAsks?.length ?? 0) > 0, "the prompt to be listed");
  expect(await calls.answerPermission("refusing", summaryOf("refusing")!.permissionAsks![0]!.id, false)).toEqual({ ok: true });
  await waitUntil(() => readFileSync(join(folder, "transcript.jsonl"), "utf8").includes("REFUSED"), "the prompt to be refused");
}, 20_000);

const isListed = (name: string, count: number) => (summaryOf(name)?.permissionAsks?.length ?? 0) === count;

test("a call too big to show can't be allowed, whatever sends the answer, but can be denied", async () => {
  const folder = await startIn("too-big", "too-big");
  await waitUntil(() => stateOf("too-big") === "idle", "the session to be ready");
  expect(await calls.send("too-big", `prompt-big ${COPIED_LIMITS.maxCallDetailsBytes}`)).toEqual({ ok: true });
  await waitUntil(() => isListed("too-big", 1), "the call to be listed");
  expect(summaryOf("too-big")!.permissionAsks![0]).toEqual({ id: "big-first", tool: "Write", details: null });
  expect(await calls.answerPermission("too-big", "big-first", true)).toMatchObject({ ok: false, code: "not-shown" });
  expect(summaryOf("too-big")!.permissionAsks).toHaveLength(1);
  expect(await calls.answerPermission("too-big", "big-first", false)).toEqual({ ok: true });
  await waitUntil(() => readFileSync(join(folder, "transcript.jsonl"), "utf8").includes("REFUSED"), "the call to be refused");
}, 20_000);

test("a call that doesn't fit beside another is shown, and can be allowed, once that one is answered", async () => {
  const folder = await startIn("two-big", "two-big");
  await waitUntil(() => stateOf("two-big") === "idle", "the session to be ready");
  const size = Math.ceil(COPIED_LIMITS.maxCallDetailsBytes * 0.6);
  expect(await calls.send("two-big", `prompt-big-two ${size}`)).toEqual({ ok: true });
  await waitUntil(() => isListed("two-big", 2), "both calls to be listed");
  expect(summaryOf("two-big")!.permissionAsks!.map(({ details }) => details?.[1]?.text.length ?? null)).toEqual([size, null]);
  expect(await calls.answerPermission("two-big", "big-second", true)).toMatchObject({ ok: false, code: "not-shown" });
  expect(await calls.answerPermission("two-big", "big-first", true)).toEqual({ ok: true });
  await waitUntil(() => isListed("two-big", 1) && summaryOf("two-big")!.permissionAsks![0]!.details !== null, "the second to be shown");
  expect(await calls.answerPermission("two-big", "big-second", true)).toEqual({ ok: true });
  await waitUntil(() => readFileSync(join(folder, "transcript.jsonl"), "utf8").includes("APPROVED APPROVED"), "both to be allowed");
}, 20_000);

const askQuestions = async (name: string, message: string) => {
  const folder = await startIn(name, name);
  await waitUntil(() => stateOf(name) === "idle", "the session to be ready");
  expect(await calls.send(name, message)).toEqual({ ok: true });
  await waitUntil(() => (summaryOf(name)?.permissionAsks?.length ?? 0) > 0, "the questions to be listed");
  return { ask: summaryOf(name)!.permissionAsks![0]!, transcript: () => readFileSync(join(folder, "transcript.jsonl"), "utf8").replaceAll("\\", "") };
};

test("Claude's own questions are listed whole; they can't be allowed without answers, and the answers get to Claude", async () => {
  const { ask, transcript } = await askQuestions("questions", "questions");
  expect(ask).toMatchObject({
    tool: "AskUserQuestion",
    questions: [{ question: "Which size?", header: "Size", options: [{ label: "Small", description: "fits" }, { label: "Large", description: "" }], multiSelect: false }],
  });
  expect(await calls.answerPermission("questions", ask.id, true)).toMatchObject({ ok: false, code: "not-a-choice" });
  expect(await calls.answerQuestions("questions", ask.id, [{ choices: [7] }])).toMatchObject({ ok: false, code: "not-a-choice" });
  expect(summaryOf("questions")?.permissionAsks).toHaveLength(1);
  expect(await calls.answerQuestions("questions", ask.id, [{ choices: [1] }])).toEqual({ ok: true });
  await waitUntil(() => transcript().includes('"answers":{"Which size?":"Large"}'), "the answer to get there");
  await waitUntil(() => summaryOf("questions")?.permissionAsks === undefined, "the questions to leave the list");
  expect(await calls.answerQuestions("questions", ask.id, [{ choices: [1] }])).toMatchObject({ ok: false, code: "closed" });
}, 20_000);

test("questions that can't be shown can only be turned down, and answers never allow another tool", async () => {
  const { ask, transcript } = await askQuestions("bad-questions", "bad-questions");
  expect(ask.questions).toBeUndefined();
  expect(await calls.answerPermission("bad-questions", ask.id, true)).toMatchObject({ ok: false, code: "not-a-choice" });
  expect(await calls.answerPermission("bad-questions", ask.id, false)).toEqual({ ok: true });
  await waitUntil(() => transcript().includes('"behavior":"deny"'), "the no to get there");

  const bash = await askQuestions("not-questions", "prompt");
  expect(await calls.answerQuestions("not-questions", bash.ask.id, [{ choices: [0] }])).toMatchObject({ ok: false, code: "closed" });
  expect(await calls.answerPermission("not-questions", bash.ask.id, false)).toEqual({ ok: true });
}, 20_000);
