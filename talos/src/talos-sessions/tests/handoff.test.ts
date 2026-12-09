import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_HANDOFF_SETTINGS, isHandoffDue, readHandoffSettings, type HandoffSettings } from "../handoff-settings";
import { homePaths } from "../constants";
import { connectToSessions, type RunnerEvent, type SessionSummary } from "../index";

// Handing off, on the real session runner with the fake Claude. What went in,
// and in what order, is in each folder's submits.log.
const home = mkdtempSync(join(tmpdir(), "talos-handoff-"));
process.env.FAKE_HANDOFF = "1";
const calls = connectToSessions({ home, runnerScript: new URL("./fake/fake-runner.ts", import.meta.url).pathname });

const MANUAL: HandoffSettings = { isAuto: false, warnPercent: 60, autoPercent: 80, timing: "after-task" };
let sessions: SessionSummary[] = [];
let notices: string[] = [];
let stages: string[] = [];
const onEvent = (event: RunnerEvent) => {
  if (event.type === "notice") notices = [...notices, `${event.sessionId}: ${event.message}`];
  if (event.type !== "sessions") return;
  sessions = event.sessions;
  stages = [...stages, ...event.sessions.flatMap(({ sessionId, handoff }) => (handoff ? [`${sessionId} ${handoff}`] : []))];
};
const summaryOf = (name: string) => sessions.find(({ sessionId }) => sessionId === name);
const waitUntil = async (isDone: () => boolean, what: string, ms = 10_000): Promise<void> => {
  const giveUpAt = Date.now() + ms;
  while (!isDone()) {
    if (Date.now() > giveUpAt) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(25);
  }
};
const isReady = (name: string) => summaryOf(name)?.state === "idle" && summaryOf(name)?.isTurnOver === true && !summaryOf(name)?.handoff;

const startIn = async (name: string) => {
  const folder = join(home, name);
  mkdirSync(folder);
  expect(await calls.start(name, name, folder)).toEqual({ ok: true });
  await waitUntil(() => isReady(name) && summaryOf(name)?.link === "linked", `${name} to be ready`);
  const submits = () => (existsSync(join(folder, "submits.log")) ? readFileSync(join(folder, "submits.log"), "utf8").trim().split("\n").map((line) => line.replace(/ behind 0$/, "")) : []);
  const input = () => readFileSync(join(folder, "input.jsonl"), "utf8");
  return { submits, interrupts: () => input().split('"subtype":"interrupt"').length - 1 };
};
const notesFolder = (name: string) => join(homePaths(home).handoffs, name);
const notesOf = (name: string) => (existsSync(notesFolder(name)) ? readdirSync(notesFolder(name)).sort() : []);
const ASK = "please write your handoff";

beforeAll(async () => {
  await calls.ensureRunning();
  calls.follow(onEvent);
});
beforeEach(async () => {
  stages = [];
  expect(await calls.setHandoffSettings(MANUAL)).toEqual({ ok: true });
});
afterAll(async () => {
  await calls.stopRunner().catch(() => {});
  rmSync(home, { recursive: true, force: true });
});

test("a session says how full its conversation is, as it starts and after each turn", async () => {
  await startIn("context");
  await waitUntil(() => summaryOf("context")?.context !== undefined, "the first reading");
  expect(summaryOf("context")?.context).toEqual({ usedTokens: 10_000, maxTokens: 100_000 });
  await calls.send("context", "fill 42000");
  await waitUntil(() => summaryOf("context")?.context?.usedTokens === 42_000, "the next reading");
});

test("handing off saves the note, then clears, then says where the note is, never what's in it", async () => {
  const { submits } = await startIn("handed");
  expect(await calls.handOff("handed")).toMatchObject({ ok: false, code: "not-now" });
  await calls.send("handed", "fill 50000");
  await waitUntil(() => isReady("handed") && submits().length === 1 && summaryOf("handed")?.context?.usedTokens === 50_000, "the turn");
  expect(await calls.handOff("handed")).toEqual({ ok: true });
  await waitUntil(() => submits().length === 4 && isReady("handed"), "the handoff");
  const [note] = notesOf("handed");
  expect(submits()).toEqual(["fill 50000", ASK, "/clear", `pick up ${note} and carry on`]);
  const path = join(notesFolder("handed"), note!);
  expect(readFileSync(path, "utf8")).toBe("# Note at 50000\n");
  expect(statSync(path).mode & 0o777).toBe(0o600);
  await waitUntil(() => summaryOf("handed")?.context?.usedTokens === 10_000, "the cleared conversation's reading");
  expect([...new Set(stages)]).toContain("handed writing");
  // The note isn't in what every page is sent.
  expect(JSON.stringify(sessions)).not.toContain("Note at");
  // Its notes go when it ends: its id is never used again.
  expect(await calls.stop("handed")).toEqual({ ok: true });
  await waitUntil(() => !existsSync(notesFolder("handed")), "its notes to go");
});

test("messages sent meanwhile wait, and go in after the session picks up; a second handoff is refused", async () => {
  const { submits } = await startIn("slow-note-waits");
  await calls.send("slow-note-waits", "hello");
  await waitUntil(() => isReady("slow-note-waits") && submits().length === 1, "the turn");
  await calls.handOff("slow-note-waits");
  await waitUntil(() => summaryOf("slow-note-waits")?.handoff === "writing", "the note to be started");
  await calls.send("slow-note-waits", "one");
  await calls.send("slow-note-waits", "two");
  expect(await calls.handOff("slow-note-waits")).toMatchObject({ ok: false, code: "already-asking" });
  await waitUntil(() => summaryOf("slow-note-waits")?.waitingMessages?.length === 2, "both to wait");
  // Sent now, it goes first, but the handoff still finishes.
  await calls.sendNow("slow-note-waits", summaryOf("slow-note-waits")!.waitingMessages![1]!.id);
  await waitUntil(() => submits().length === 6, "everything to go in", 15_000);
  const [note] = notesOf("slow-note-waits");
  expect(submits()).toEqual(["hello", ASK, "/clear", `pick up ${note} then wait`, "two", "one"]);
}, 25_000);

test("after a task: at the limit by itself, once the turn is over, and only once", async () => {
  await calls.setHandoffSettings({ ...MANUAL, isAuto: true });
  const { submits, interrupts } = await startIn("auto-after");
  await calls.send("auto-after", "fill 79000");
  await waitUntil(() => isReady("auto-after") && summaryOf("auto-after")?.context?.usedTokens === 79_000, "under the limit");
  await Bun.sleep(300);
  expect(submits()).toEqual(["fill 79000"]);
  await calls.send("auto-after", "fill 80000");
  await waitUntil(() => submits().length === 5 && isReady("auto-after"), "the handoff");
  expect(submits().slice(1, 4)).toEqual(["fill 80000", ASK, "/clear"]);
  await Bun.sleep(500);
  expect([submits().length, interrupts(), notesOf("auto-after").length]).toEqual([5, 0, 1]);
}, 20_000);

test("mid-task: the turn is stopped at the limit, and the note is still saved before clearing", async () => {
  await calls.setHandoffSettings({ ...MANUAL, isAuto: true, timing: "mid-task" });
  const { submits, interrupts } = await startIn("auto-mid");
  await calls.send("auto-mid", "fill-long 85000");
  // The reading comes a few seconds after the last one, as the session works.
  await waitUntil(() => submits().length === 4 && isReady("auto-mid"), "the handoff", 15_000);
  const [note] = notesOf("auto-mid");
  expect(submits()).toEqual(["fill-long 85000", ASK, "/clear", `pick up ${note} and carry on`]);
  expect(interrupts()).toBe(1);
}, 25_000);

test("sent now while a handoff is wanted, a message doesn't stop the turn, and goes in after the handoff", async () => {
  await calls.setHandoffSettings({ ...MANUAL, isAuto: true });
  const { submits, interrupts } = await startIn("wanted-send-now");
  await calls.send("wanted-send-now", "fill-long 85000");
  await waitUntil(() => summaryOf("wanted-send-now")?.handoff === "wanted", "the handoff to be wanted", 15_000);
  await calls.send("wanted-send-now", "after");
  await waitUntil(() => summaryOf("wanted-send-now")?.waitingMessages?.length === 1, "the message to wait");
  await calls.sendNow("wanted-send-now", summaryOf("wanted-send-now")!.waitingMessages![0]!.id);
  await Bun.sleep(300);
  expect(interrupts()).toBe(0);
  await waitUntil(() => submits().at(-1) === "after" && isReady("wanted-send-now"), "the handoff, then the message", 20_000);
  expect(submits().slice(0, 3)).toEqual(["fill-long 85000", ASK, "/clear"]);
}, 35_000);

test("after a task, a long turn over the limit is never stopped", async () => {
  await calls.setHandoffSettings({ ...MANUAL, isAuto: true });
  const { submits, interrupts } = await startIn("auto-patient");
  await calls.send("auto-patient", "fill-long 85000");
  await waitUntil(() => summaryOf("auto-patient")?.handoff === "wanted", "the handoff to be wanted", 15_000);
  expect(submits()).toEqual(["fill-long 85000"]);
  // Turned off before it begins, it isn't wanted any more.
  await calls.setHandoffSettings(MANUAL);
  await waitUntil(() => isReady("auto-patient"), "the turn to end", 15_000);
  await Bun.sleep(300);
  expect([submits(), interrupts(), notesOf("auto-patient")]).toEqual([["fill-long 85000"], 0, []]);
}, 35_000);

test("a note that can't be saved, or a turn that fails, clears nothing, says so, and isn't tried again by itself", async () => {
  mkdirSync(homePaths(home).handoffs, { recursive: true });
  writeFileSync(notesFolder("unsaved"), "a file where its folder goes");
  await calls.setHandoffSettings({ ...MANUAL, isAuto: true });
  for (const name of ["unsaved", "failing"]) {
    const { submits } = await startIn(name);
    await calls.send(name, "fill 90000");
    await waitUntil(() => notices.some((notice) => notice.startsWith(`${name}: Couldn't hand off`)), `${name}'s notice`);
    await waitUntil(() => isReady(name), `${name} to be ready`);
    await Bun.sleep(500);
    expect(submits()).toEqual(["fill 90000", ASK]);
    expect(notices.filter((notice) => notice.startsWith(name))).toHaveLength(1);
    expect(notices.find((notice) => notice.startsWith(name))).toContain("nothing was cleared");
    // The person's next message lets it try again.
    await calls.send(name, "fill 91000");
    await waitUntil(() => submits().length === 4, `${name} to try again`);
    expect(submits()[3]).toBe(ASK);
  }
}, 30_000);

test("a session waiting on a question hands off only once it's answered", async () => {
  const { submits } = await startIn("question");
  await calls.send("question", "go");
  await waitUntil(() => summaryOf("question")?.state === "needs-you" && summaryOf("question")?.isTurnOver === true, "its question");
  expect(await calls.handOff("question")).toMatchObject({ ok: false, code: "not-now", reason: "Answer its question first" });
  const { id } = summaryOf("question")!.openOutputs[0]!;
  expect(await calls.answer("question", id, 0)).toEqual({ ok: true });
  await waitUntil(() => isReady("question") && submits().length === 2, "the answer's turn");
  expect(await calls.handOff("question")).toEqual({ ok: true });
  await waitUntil(() => submits().length === 5, "the handoff");
  expect(submits().slice(2, 4)).toEqual([ASK, "/clear"]);
}, 20_000);

test("interrupting stops a handoff before it clears, and messages go in again", async () => {
  const { submits } = await startIn("slow-note-stopped");
  await calls.send("slow-note-stopped", "hello");
  await waitUntil(() => isReady("slow-note-stopped") && submits().length === 1, "the turn");
  await calls.handOff("slow-note-stopped");
  await waitUntil(() => summaryOf("slow-note-stopped")?.handoff === "writing", "the note to be started");
  expect(await calls.interrupt("slow-note-stopped")).toEqual({ ok: true });
  await waitUntil(() => !summaryOf("slow-note-stopped")?.handoff, "the handoff to stop");
  await calls.send("slow-note-stopped", "after");
  await waitUntil(() => submits().includes("after"), "the next message");
  expect([submits(), notesOf("slow-note-stopped")]).toEqual([["hello", ASK, "after"], []]);
}, 20_000);

test("a conversation that doesn't say it was cleared never gets the message to pick up, or anything else meanwhile", async () => {
  const { submits } = await startIn("unclearing");
  await calls.send("unclearing", "hello");
  await waitUntil(() => isReady("unclearing") && submits().length === 1, "the turn");
  await calls.handOff("unclearing");
  await waitUntil(() => submits().includes("/clear"), "the clear");
  await calls.send("unclearing", "meanwhile");
  await Bun.sleep(700);
  expect(submits()).toEqual(["hello", ASK, "/clear"]);
  expect(notesOf("unclearing")).toHaveLength(1);
});

test("the handoff's note can't be asked for as a kind, or given outside a handoff", async () => {
  await startIn("direct");
  await expect(calls.ask("direct", "handoff")).rejects.toThrow("400");
});

test("settings are checked, kept on disk, and in every session's summary", async () => {
  await startIn("settings");
  const changed: HandoffSettings = { isAuto: true, warnPercent: 40, autoPercent: 50, timing: "mid-task" };
  expect(await calls.setHandoffSettings(changed)).toEqual({ ok: true });
  expect(await calls.handoffSettings()).toEqual(changed);
  expect(JSON.parse(readFileSync(homePaths(home).handoffSettings, "utf8"))).toEqual(changed);
  await waitUntil(() => summaryOf("settings")?.handoffSettings?.autoPercent === 50, "the summary");
  await expect(calls.setHandoffSettings({ ...changed, autoPercent: 5 })).rejects.toThrow("400");
  expect(await calls.handoffSettings()).toEqual(changed);
});

test.each([
  ["the defaults", DEFAULT_HANDOFF_SETTINGS, true],
  ["a warning above a limit that's off", { isAuto: false, warnPercent: 90, autoPercent: 80, timing: "after-task" }, true],
  ["a warning above the limit", { isAuto: true, warnPercent: 90, autoPercent: 80, timing: "after-task" }, false],
  ["a limit a fresh conversation could be over", { isAuto: true, warnPercent: 5, autoPercent: 19, timing: "after-task" }, false],
  ["a limit too close to full", { isAuto: true, warnPercent: 5, autoPercent: 96, timing: "after-task" }, false],
  ["part of a percent", { isAuto: true, warnPercent: 5.5, autoPercent: 80, timing: "after-task" }, false],
  ["another timing", { isAuto: true, warnPercent: 60, autoPercent: 80, timing: "now" }, false],
  ["nothing", null, false],
])("settings: %s", (_name, value, isRead) => {
  expect(readHandoffSettings(value) !== null).toBe(isRead);
});

test("it's due at the limit, but never while the conversation has barely grown", () => {
  const settings: HandoffSettings = { ...DEFAULT_HANDOFF_SETTINGS, autoPercent: 20 };
  const isDue = (usedTokens: number, freshTokens: number, changes: Partial<HandoffSettings> = {}) => isHandoffDue({ usedTokens, maxTokens: 100_000 }, freshTokens, { ...settings, ...changes });
  expect([isDue(19_999, 5_000), isDue(20_000, 5_000), isDue(20_000, 5_000, { isAuto: false })]).toEqual([false, true, false]);
  // Its instructions alone fill 25%: cleared, it would be due again at once.
  expect([isDue(25_000, 25_000), isDue(49_999, 25_000), isDue(50_000, 25_000)]).toEqual([false, false, true]);
});
