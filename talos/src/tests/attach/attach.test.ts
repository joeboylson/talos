import { afterEach, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { runAttach } from "../../attach";
import type { RunnerEvent, SessionEntry, SessionSummary } from "../../talos-sessions";

// The real screen, drawn in memory, with keys pressed and a made-up session.
const WIDTH = 60;
const HEIGHT = 24;
const IDLE: SessionSummary = { sessionName: "fix", folderName: "talos", path: "/work", state: "idle", asks: {}, openOutputs: [], isTurnOver: true };
const WORKING: SessionSummary = { ...IDLE, state: "working", isTurnOver: false };
const prompt = (position: number, text: string): SessionEntry => ({ kind: "prompt", entryId: `e${position}`, position, text, imageCount: 0 });
const reply = (position: number, text: string): SessionEntry => ({ kind: "text", entryId: `e${position}`, position, text });

type Sent = { text: string; requestId: string };
type Result = { ok: true } | { ok: false; code: "busy"; reason: string };
let dispose = async () => {};
afterEach(() => dispose());

const attach = async (openMenu: () => Promise<string | null> = async () => null) => {
  const setup = await createTestRenderer({ width: WIDTH, height: HEIGHT, exitOnCtrlC: false });
  dispose = setup.dispose;
  const sent: Sent[] = [];
  const called: string[] = [];
  // Each send waits until the test answers it.
  const answers: ((result: Result) => void)[] = [];
  let emit = (_event: RunnerEvent) => {};
  const sessions = {
    follow: (onEvent: (event: RunnerEvent) => void) => {
      emit = onEvent;
      return { stop: () => void called.push("stop following"), ended: new Promise<void>(() => {}) };
    },
    send: (_name: string, text: string, _images?: unknown, requestId = "") => {
      sent.push({ text, requestId });
      return new Promise<Result>((resolve) => void answers.push(resolve));
    },
    answer: async (_name: string, outputId: string, choice: number) => (called.push(`answer ${outputId} ${choice}`), { ok: true as const }),
    answerPermission: async (_name: string, id: string, isAllowed: boolean) => (called.push(`permission ${id} ${isAllowed}`), { ok: true as const }),
    interrupt: async () => (called.push("interrupt"), { ok: true as const }),
  };
  const ended = runAttach(setup.renderer, sessions as unknown as Parameters<typeof runAttach>[1], "fix", { isColored: true, openMenu });
  const screen = async () => {
    await Bun.sleep(5);
    await setup.flush();
    return setup.captureCharFrame();
  };
  const show = (session: SessionSummary) => emit({ type: "sessions", sessions: [session] });
  const addEntries = (...entries: SessionEntry[]) => emit({ type: "session-entries", sessionName: "fix", entries });
  const type = async (text: string) => {
    await setup.mockInput.typeText(text);
    setup.mockInput.pressEnter();
  };
  show(IDLE);
  return { ...setup, sent, called, answers, ended, screen, show, addEntries, type, emit: (event: RunnerEvent) => emit(event) };
};

test("the person's messages are bubbles on the right, Claude's words are on the left, and the state is below", async () => {
  const { addEntries, screen } = await attach();
  addEntries(prompt(0, "fix the login"), reply(1, "On it."));
  const lines = (await screen()).split("\n");
  const question = lines.find((line) => line.includes("fix the login"))!;
  expect(question.trimEnd()).toEndWith("│");
  expect(question.indexOf("fix the login")).toBeGreaterThan(WIDTH / 2);
  expect(lines.find((line) => line.includes("On it."))!.indexOf("On it.")).toBeLessThan(3);
  expect(lines.filter((line) => line.trim()).at(-1)).toContain("● ready");
});

test("a message shows the moment it's sent, marked as sending, and once when it's saved", async () => {
  const { type, screen, sent, answers, addEntries } = await attach();
  await type("hello there");
  const sending = await screen();
  expect(sent.map(({ text }) => text)).toEqual(["hello there"]);
  expect(answers).toHaveLength(1);
  expect(sending.split("hello there")).toHaveLength(2);
  expect(sending).toContain("◌");

  // The saved copy can come before the send is answered.
  addEntries(prompt(0, "hello there"));
  answers[0]!({ ok: true });
  const saved = await screen();
  expect(saved.split("hello there")).toHaveLength(2);
  expect(saved).not.toContain("◌");
});

test("even a one-letter message shows that it's sending", async () => {
  const { type, screen } = await attach();
  await type("k");
  expect(await screen()).toContain("◌");
});

test("a message that can't be sent stays, with why", async () => {
  const { type, screen, answers } = await attach();
  await type("hello there");
  answers[0]!({ ok: false, code: "busy", reason: "too many waiting" });
  const shown = await screen();
  expect(shown).toContain("hello there");
  expect(shown).toContain("✗ too many waiting");
  expect(shown).not.toContain("◌");
});

test("a message given back goes in the box, before what's typed; someone else's is a note", async () => {
  const { type, screen, sent, answers, emit, mockInput } = await attach();
  await type("first");
  answers[0]!({ ok: true });
  await mockInput.typeText("second");
  emit({ type: "message-returned", sessionName: "fix", text: "first", requestId: sent[0]!.requestId });
  emit({ type: "message-returned", sessionName: "fix", text: "from a phone", requestId: "theirs" });
  const shown = await screen();
  expect(shown).not.toContain("◌");
  expect(shown.split("first")).toHaveLength(2);
  expect(shown).toContain("not sent: from a phone");
  mockInput.pressEnter();
  await screen();
  expect(sent.at(-1)!.text).toBe("first\n\nsecond");
});

test("Ctrl+J and pasted lines stay in one message; up and down bring back what was sent", async () => {
  const { type, screen, sent, mockInput } = await attach();
  await mockInput.typeText("one");
  mockInput.pressKey("\n");
  await mockInput.pasteBracketedText("two\nthree");
  mockInput.pressEnter();
  await type("four");
  await screen();
  expect(sent.map(({ text }) => text)).toEqual(["one\ntwo\nthree", "four"]);
  mockInput.pressArrow("up");
  mockInput.pressArrow("up");
  mockInput.pressArrow("down");
  mockInput.pressEnter();
  await screen();
  expect(sent.at(-1)!.text).toBe("four");
});

test("a permission question stays above the box until it's answered", async () => {
  const { show, screen, type, called, sent } = await attach();
  show({ ...IDLE, state: "needs-you", isTurnOver: false, permissionAsks: [{ id: "tu1", tool: "Bash", summary: "rm -rf build" }] });
  expect(await screen()).toContain("? Allow Bash? rm -rf build y/n");
  await type("y");
  await screen();
  expect([called, sent]).toEqual([["permission tu1 true"], []]);
  show(IDLE);
  expect(await screen()).not.toContain("Allow Bash?");
});

test("a new entry doesn't move someone reading further up; sending goes back to the end", async () => {
  const { addEntries, screen, mockInput, type } = await attach();
  addEntries(...Array.from({ length: 60 }, (_, position) => reply(position, `line ${position}.`)));
  expect(await screen()).toContain("line 59.");
  mockInput.pressKey("\x1b[5~");
  mockInput.pressKey("\x1b[5~");
  const above = await screen();
  expect(above).not.toContain("line 59.");
  addEntries(reply(60, "line 60."));
  expect(await screen()).toBe(above);
  await type("back down");
  expect(await screen()).toContain("back down");
});

test("text can't move the cursor or change the terminal", async () => {
  const { addEntries, screen, captureSpans } = await attach();
  addEntries(reply(0, "safe\x1b[2J\x1b]0;title\x07 text"));
  await screen();
  expect(JSON.stringify(captureSpans().lines)).not.toMatch(/\\u001b|\\u0007/);
});

test("Ctrl+C stops a running turn, then leaves; Ctrl+D leaves only with nothing typed", async () => {
  const first = await attach();
  first.show(WORKING);
  first.mockInput.pressCtrlC();
  await first.screen();
  expect(first.called).toEqual(["interrupt"]);
  first.show(IDLE);
  first.mockInput.pressCtrlC();
  expect(await first.ended).toBe("left fix running");
  expect(first.called).toEqual(["interrupt", "stop following"]);
  await first.dispose();

  const second = await attach();
  await second.mockInput.typeText("x");
  second.mockInput.pressKey("d", { ctrl: true });
  await second.screen();
  expect(second.called).toEqual([]);
  second.mockInput.pressBackspace();
  second.mockInput.pressKey("d", { ctrl: true });
  expect(await second.ended).toBe("left fix running");
});

test("it says so when the session ends, or the screen is closed", async () => {
  const first = await attach();
  first.emit({ type: "sessions", sessions: [] });
  expect(await first.ended).toBe("fix ended");
  await first.dispose();

  const second = await attach();
  second.renderer.destroy();
  expect(await second.ended).toBe("left fix running");
});

// Loaded with everything else, a terminal UI that can't load would stop the
// background service too.
test("only attach loads the terminal UI", async () => {
  const isLoaded = `
    import ${JSON.stringify(new URL("../../session-commands.ts", import.meta.url).pathname)};
    console.log(Object.keys(require.cache).some((path) => path.includes("@opentui")));`;
  const child = Bun.spawn([process.execPath, "-e", isLoaded], { stdout: "pipe", stderr: "pipe" });
  expect((await new Response(child.stdout).text()).trim()).toBe("false");
});
