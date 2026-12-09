import { afterEach, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { runAttach } from "../../attach";
import type { RunnerEvent, SessionEntry, SessionSummary } from "../../talos-sessions";

// The real screen, drawn in memory, with keys pressed and a made-up session.
const WIDTH = 60;
const HEIGHT = 24;
const IDLE: SessionSummary = { sessionId: "fix", name: "fix", folderName: "talos", path: "/work", state: "idle", asks: {}, openOutputs: [], isTurnOver: true };
const WORKING: SessionSummary = { ...IDLE, state: "working", isTurnOver: false };
const prompt = (position: number, text: string): SessionEntry => ({ kind: "prompt", entryId: `e${position}`, position, text, imageCount: 0 });
const reply = (position: number, text: string): SessionEntry => ({ kind: "text", entryId: `e${position}`, position, text });

type Sent = { text: string; requestId: string };
type Result = { ok: true } | { ok: false; code: "busy"; reason: string };
let dispose = async () => {};
afterEach(() => dispose());

// colors: what the terminal says its own are, or null if it doesn't say.
type Colors = { defaultForeground: string | null; defaultBackground: string | null };
const attach = async (colors: Colors = { defaultForeground: null, defaultBackground: null }) => {
  const setup = await createTestRenderer({ width: WIDTH, height: HEIGHT, exitOnCtrlC: false });
  dispose = setup.dispose;
  const copied: string[] = [];
  Object.assign(setup.renderer, { getPalette: async () => colors, copyToClipboardOSC52: (text: string) => copied.push(text) > 0 });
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
    sendNow: async (_name: string, id: string) => (called.push(`send now ${id}`), id === "gone" ? { ok: false as const, code: "closed" as const, reason: "That message isn't waiting any more" } : { ok: true as const }),
    answer: async (_name: string, outputId: string, choice: number) => (called.push(`answer ${outputId} ${choice}`), { ok: true as const }),
    answerPermission: async (_name: string, id: string, isAllowed: boolean) => (called.push(`permission ${id} ${isAllowed}`), { ok: true as const }),
    answerQuestions: async (_name: string, id: string, answers: unknown) => (called.push(`questions ${id} ${JSON.stringify(answers)}`), id === "gone" ? { ok: false as const, code: "closed" as const, reason: "Those questions were already answered" } : { ok: true as const }),
    interrupt: async () => (called.push("interrupt"), { ok: true as const }),
  };
  const ended = runAttach(setup.renderer, sessions as unknown as Parameters<typeof runAttach>[1], "fix", { isColored: true, openMenu: async () => null });
  const screen = async () => {
    await Bun.sleep(5);
    await setup.flush();
    return setup.captureCharFrame();
  };
  const show = (session: SessionSummary) => emit({ type: "sessions", sessions: [session] });
  const addEntries = (...entries: SessionEntry[]) => emit({ type: "session-entries", sessionId: "fix", entries });
  const type = async (text: string) => {
    await setup.mockInput.typeText(text);
    setup.mockInput.pressEnter();
  };
  show(IDLE);
  return { ...setup, copied, sent, called, answers, ended, screen, show, addEntries, type, emit: (event: RunnerEvent) => emit(event) };
};

test("the person's messages are bubbles on the right, Claude's words are on the left, and the state is below", async () => {
  const { addEntries, screen } = await attach();
  addEntries(prompt(0, "fix the login"), reply(1, "On it."));
  const lines = (await screen()).split("\n");
  const question = lines.find((line) => line.includes("fix the login"))!;
  expect(question.trimEnd()).toEndWith("│");
  expect(question.indexOf("fix the login")).toBeGreaterThan(WIDTH / 2);
  expect(lines.find((line) => line.includes("On it."))!.indexOf("On it.")).toBeLessThan(3);
  expect(lines.filter((line) => line.trim()).at(-1)).toContain("█ ready");
});

test("a message shows the moment it's sent, marked as sending, and once when it's saved", async () => {
  const { type, screen, sent, answers, addEntries } = await attach();
  await type("hello there");
  const sending = await screen();
  expect(sent.map(({ text }) => text)).toEqual(["hello there"]);
  expect(answers).toHaveLength(1);
  expect(sending.split("hello there")).toHaveLength(2);
  expect(sending).toContain("░");

  // The saved copy can come before the send is answered.
  addEntries(prompt(0, "hello there"));
  answers[0]!({ ok: true });
  const saved = await screen();
  expect(saved.split("hello there")).toHaveLength(2);
  expect(saved).not.toContain("░");
});

test("even a one-letter message shows that it's sending", async () => {
  const { type, screen } = await attach();
  await type("k");
  expect(await screen()).toContain("░");
});

test("a message that can't be sent stays, with why", async () => {
  const { type, screen, answers } = await attach();
  await type("hello there");
  answers[0]!({ ok: false, code: "busy", reason: "too many waiting" });
  const shown = await screen();
  expect(shown).toContain("hello there");
  expect(shown).toContain("✗ too many waiting");
  expect(shown).not.toContain("░");
});

test("a message given back goes in the box, before what's typed; someone else's is a note", async () => {
  const { type, screen, sent, answers, emit, mockInput } = await attach();
  await type("first");
  answers[0]!({ ok: true });
  await mockInput.typeText("second");
  emit({ type: "message-returned", sessionId: "fix", text: "first", requestId: sent[0]!.requestId });
  emit({ type: "message-returned", sessionId: "fix", text: "from a phone", requestId: "theirs" });
  const shown = await screen();
  expect(shown).not.toContain("░");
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

test("a \\ at the end, then Enter, starts a new line instead of sending", async () => {
  const { type, screen, sent, mockInput } = await attach();
  await mockInput.typeText("one\\");
  mockInput.pressEnter();
  await type("two");
  await screen();
  expect(sent.map(({ text }) => text)).toEqual(["one\ntwo"]);
});

test("Escape stops a running turn, and does nothing with none running", async () => {
  const { show, screen, called, mockInput } = await attach();
  show(WORKING);
  mockInput.pressEscape();
  // A lone Escape counts only once no more keys follow it.
  await Bun.sleep(60);
  expect(called).toEqual(["interrupt"]);
  show(IDLE);
  mockInput.pressEscape();
  // A lone Escape counts only once no more keys follow it.
  await Bun.sleep(60);
  expect(called).toEqual(["interrupt"]);
});

test("a permission question stays above the box until it's answered", async () => {
  const { show, screen, type, called, sent } = await attach();
  show({ ...IDLE, state: "needs-you", isTurnOver: false, permissionAsks: [{ id: "tu1", tool: "Bash", details: [{ name: "command", text: "rm -rf build" }] }] });
  const asking = await screen();
  expect(asking).toContain("? Allow Bash?");
  expect(asking).toContain("rm -rf build");
  await type("y");
  await screen();
  expect([called, sent]).toEqual([["permission tu1 true"], []]);
  show(IDLE);
  const answered = await screen();
  expect(answered).not.toContain("Allow Bash?");
  expect(answered).not.toContain("rm -rf build");
});

test("what a call would do is right above its question, after everything said before and since", async () => {
  const { show, screen, addEntries } = await attach();
  show({ ...IDLE, state: "needs-you", isTurnOver: false, permissionAsks: [{ id: "tu1", tool: "Bash", details: [{ name: "command", text: "rm -rf build" }] }] });
  // A chat that's just opened gets its history after the question.
  addEntries(...Array.from({ length: 60 }, (_, position) => reply(position, `line ${position}.`)));
  const shown = await screen();
  expect(shown).toContain("rm -rf build");
  expect(shown.indexOf("rm -rf build")).toBeGreaterThan(shown.indexOf("line 59."));
  expect(shown.indexOf("Allow Bash?")).toBeGreaterThan(shown.indexOf("rm -rf build"));
});

test("a long call can be read from its first line to its last, and the message box stays on screen", async () => {
  const { show, screen, mockInput } = await attach();
  const text = Array.from({ length: 80 }, (_, line) => `step ${line};`).join("\n");
  show({ ...IDLE, state: "needs-you", isTurnOver: false, permissionAsks: [{ id: "tu1", tool: "Bash", details: [{ name: "command", text }] }] });
  const seen = new Set<string>();
  for (let page = 0; page < 30; page += 1) {
    const shown = await screen();
    expect(shown).toContain("Allow Bash?");
    expect(shown).toContain("╰");
    (shown.match(/step \d+;/g) ?? []).forEach((step) => seen.add(step));
    mockInput.pressKey("\x1b[5~");
  }
  expect(seen.size).toBe(80);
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

test("clicking anywhere keeps the focus in the message box", async () => {
  const { addEntries, screen, mockMouse, type, sent } = await attach();
  addEntries(reply(0, "Some words to click"));
  await screen();
  await mockMouse.click(5, 1);
  await mockMouse.click(5, HEIGHT - 8);
  await mockMouse.click(5, HEIGHT - 1);
  await type("still typing");
  await screen();
  expect(sent.map(({ text }) => text)).toEqual(["still typing"]);
});

const hexOf = ({ r, g, b }: { r: number; g: number; b: number }) => `#${[r, g, b].map((part) => Math.round(part * 255).toString(16).padStart(2, "0")).join("")}`;
test("selected text is copied, and shows the terminal's colors swapped; typing still goes to the box", async () => {
  const { addEntries, screen, mockMouse, captureSpans, copied, type, sent } = await attach({ defaultForeground: "#c0caf5", defaultBackground: "#1a1b26" });
  addEntries(reply(0, "Select these words"));
  await screen();
  await mockMouse.drag(1, 1, 12, 1);
  await screen();
  expect(copied).toEqual(["Select these"]);
  const selected = captureSpans().lines.flatMap(({ spans }) => spans).find(({ text }) => text === "Select these")!;
  expect([hexOf(selected.fg), hexOf(selected.bg)]).toEqual(["#1a1b26", "#c0caf5"]);
  await type("next");
  expect(sent.map(({ text }) => text)).toEqual(["next"]);
});

test("a selection shows even if the terminal doesn't say its colors", async () => {
  const { addEntries, screen, mockMouse, captureSpans } = await attach();
  addEntries(reply(0, "Select these words"));
  await screen();
  await mockMouse.drag(1, 1, 12, 1);
  await screen();
  const selected = captureSpans().lines.flatMap(({ spans }) => spans).find(({ text }) => text === "Select these")!;
  // "default" as a background would be the normal background: nothing to see.
  expect([selected.fg.intent, selected.bg.intent]).toEqual(["indexed", "indexed"]);
});

const waitingWith = (...waitingMessages: { id: string; text: string }[]): SessionSummary => ({ ...WORKING, waitingMessages });

test("Tab picks a waiting message, the next, then goes back to the box; Enter sends the picked one now", async () => {
  const { show, screen, mockInput, called, sent } = await attach();
  show(waitingWith({ id: "w1", text: "from a phone" }, { id: "w2", text: "also waiting" }));
  const shown = await screen();
  expect(shown.split("send now")).toHaveLength(4);
  expect(shown).toContain("Tab: send now");

  await mockInput.typeText("draft");
  mockInput.pressTab();
  mockInput.pressTab();
  mockInput.pressTab();
  mockInput.pressEnter();
  await screen();
  expect([called, sent.map(({ text }) => text)]).toEqual([[], ["draft"]]);

  mockInput.pressTab();
  mockInput.pressTab();
  mockInput.pressEnter();
  await screen();
  expect(called).toEqual(["send now w2"]);
});

test("with one picked, Esc goes back, typing goes in the box, and one that goes in by itself is let go", async () => {
  const { show, screen, mockInput, called, sent, type } = await attach();
  show(waitingWith({ id: "w1", text: "waiting" }));
  mockInput.pressTab();
  mockInput.pressEscape();
  await Bun.sleep(100);
  await type("one");
  mockInput.pressTab();
  await type("two");
  show(waitingWith({ id: "w1", text: "waiting" }, { id: "w2", text: "other" }));
  mockInput.pressTab();
  show(waitingWith({ id: "w2", text: "other" }));
  await type("three");
  await screen();
  expect([called, sent.map(({ text }) => text)]).toEqual([[], ["one", "two", "three"]]);
});

test("a waiting message's send now can be clicked, and says so if it's too late; with no turn running there's none", async () => {
  const { show, screen, mockMouse, called, type, sent } = await attach();
  show(waitingWith({ id: "gone", text: "waiting" }));
  const lines = (await screen()).split("\n");
  const y = lines.findIndex((line) => line.includes("send now"));
  await mockMouse.click(lines[y]!.indexOf("send now") + 2, y);
  expect(await screen()).toContain("That message isn't waiting any more");
  expect(called).toEqual(["send now gone"]);
  await type("still in the box");
  expect(sent.map(({ text }) => text)).toEqual(["still in the box"]);
  show({ ...IDLE, waitingMessages: [{ id: "w1", text: "waiting" }] });
  expect(await screen()).not.toContain("send now");
});

test("a message sent from here that's waiting shows once, and can be sent now", async () => {
  const { show, screen, type, answers } = await attach();
  show(WORKING);
  await type("do this next");
  expect(await screen()).not.toContain("send now");
  answers[0]!({ ok: true });
  show(waitingWith({ id: "w1", text: "do this next" }));
  const shown = await screen();
  expect(shown.split("do this next")).toHaveLength(2);
  expect(shown).toContain("send now");
});

test("Markdown is drawn, and a code block has a frame with its language and keeps its long lines", async () => {
  const { addEntries, screen, resize } = await attach();
  resize(WIDTH, 40);
  const longLine = `const words = "${"many words ".repeat(8)}the end";`;
  addEntries(reply(0, `## Plan\n\nSome **bold** and \`code\`.\n\n- one\n  - two\n\n\`\`\`ts\n${longLine}\n\`\`\`\n\n| A | B |\n| - | - |\n| 1 | 2 |`));
  const shown = await screen();
  expect(shown).not.toMatch(/\*\*|```|## /);
  expect(shown).toContain("Some bold and code.");
  expect(shown).toMatch(/╭─ ts ─+╮/);
  expect(shown).toMatch(/the +│?\s*│? *end|the end/);
  expect(shown).toMatch(/│ ?1 ?│ ?2 ?│/);
});

test("a person's message is Markdown too, with its line breaks, in a bubble only as wide as it needs", async () => {
  const { addEntries, screen } = await attach();
  addEntries(prompt(0, "first line\nsecond line"), prompt(1, "try:\n\n```sh\nls -la\n```"));
  const lines = (await screen()).split("\n");
  const first = lines.findIndex((line) => line.includes("first line"));
  expect(lines[first + 1]).toContain("second line");
  expect(lines[first]!.trim().length).toBeLessThan(20);
  expect(lines.join("\n")).toMatch(/╭─ sh ─*╮/);
});

// Loading one would let a session send out what it knows in the address.
test("images in Markdown are never loaded, and a link shows where it goes", async () => {
  const asked: string[] = [];
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: ({ url }) => (asked.push(url), new Response("")) });
  const address = `127.0.0.1:${server.port}`;
  try {
    const { addEntries, screen } = await attach();
    addEntries(reply(0, `![pic](http://${address}/a.png?known=1) <img src="http://${address}/b.png">\n\n[safe](http://${address}/c)`));
    await screen();
    await Bun.sleep(300);
    expect(await screen()).toContain(`safe (http://${address}/c)`);
    expect(asked).toEqual([]);
  } finally {
    server.stop(true);
  }
});

test("a whole kept conversation of Markdown opens quickly, at its end", async () => {
  const { addEntries, screen } = await attach();
  const startMs = performance.now();
  addEntries(...Array.from({ length: 500 }, (_, position) => reply(position, `**Reply ${position}**\n\n- a\n- b\n\n\`\`\`ts\nconst x = ${position};\n\`\`\``)));
  expect(await screen()).toContain("const x = 499;");
  expect(performance.now() - startMs).toBeLessThan(2000);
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

const SIZES = { question: "Which size?", header: "Size", options: [{ label: "Small", description: "fits" }, { label: "Large", description: "" }], multiSelect: false };
const COLORS = { ...SIZES, question: "Which colors?", options: [{ label: "Red", description: "" }, { label: "Blue", description: "" }], multiSelect: true };
const asking = (id: string): SessionSummary => ({ ...IDLE, state: "needs-you", isTurnOver: false, permissionAsks: [{ id, tool: "AskUserQuestion", details: null, questions: [SIZES, COLORS] }] });

test("Claude's questions are asked one at a time and answered together, by number or in your own words", async () => {
  const { show, screen, type, called, sent } = await attach();
  show(asking("q1"));
  const first = await screen();
  ["Which size? (1 of 2)", "1 Small fits", "2 Large"].forEach((text) => expect(first).toContain(text));
  expect(first).not.toContain("Which colors?");
  // There's no option 5, so it's the answer itself. "y" would be too.
  await type("5");
  expect(await screen()).toContain("Which colors? (2 of 2)");
  expect(called).toEqual([]);
  await type("2, 1");
  expect(await screen()).not.toContain("Which colors?");
  expect([called, sent]).toEqual([['questions q1 [{"choices":[],"text":"5"},{"choices":[1,0]}]'], []]);
});

test("answers that don't get there are asked for again from the first question", async () => {
  const { show, screen, type } = await attach();
  show(asking("gone"));
  await type("1");
  await screen();
  await type("1");
  const shown = await screen();
  expect(shown).toContain("Those questions were already answered");
  expect(shown).toContain("Which size? (1 of 2)");
});

test("a reply a shorter one replaces goes away, and comes back if none does", async () => {
  const { addEntries, screen } = await attach();
  const long = reply(0, "The long reply");
  addEntries(long);
  expect(await screen()).toContain("The long reply");
  addEntries({ ...long, isReplaced: true } as SessionEntry);
  expect(await screen()).not.toContain("The long reply");
  addEntries(long);
  expect((await screen()).split("The long reply")).toHaveLength(2);
});
