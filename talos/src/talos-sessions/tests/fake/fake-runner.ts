// The fake-runner tests' session runner: a made-up note kind (sent on its own,
// doesn't wait), question kind (waits, with choices) and status kind (asked
// for), and the fake Claude.
import { appendFileSync, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { runSessionRunner, type OutputKind } from "../../index";

const home = process.argv[2];
if (!home) throw new Error("fake-runner.ts needs its home folder as its argument");

const textField = (field: string) => (input: unknown) => {
  const value = typeof input === "object" && input !== null ? Reflect.get(input, field) : undefined;
  return typeof value === "string" ? value : null;
};

const NOTE: OutputKind = {
  kind: "note",
  toolName: "send_note",
  // Padded on request, for a tools listing bigger than a socket takes at once.
  description: "send a note",
  inputSchema: { type: "object", properties: { text: { type: "string" } } },
  readFields: (input) => {
    const text = textField("text")(input);
    return text === null ? null : { text };
  },
  badInputReason: "send_note needs text",
  typedFields: {},
  waits: false,
};

const QUESTION: OutputKind = {
  kind: "question",
  toolName: "ask_question",
  description: "ask a question",
  inputSchema: { type: "object", properties: { question: { type: "string" }, choices: { type: "array", items: { type: "string" } } } },
  readFields: (input) => {
    const question = textField("question")(input);
    const choices = typeof input === "object" && input !== null ? Reflect.get(input, "choices") : undefined;
    const isChoices = Array.isArray(choices) && choices.every((choice) => typeof choice === "string");
    return question !== null && isChoices ? { question, choices } : null;
  },
  badInputReason: "ask_question needs a question and choices",
  typedFields: { choices: { allowCommands: false } },
  choicesField: "choices",
  waits: true,
};

// Asked for, never sent on its own.
const STATUS: OutputKind = {
  kind: "status",
  toolName: "send_status",
  description: "send a status",
  inputSchema: { type: "object", properties: { text: { type: "string" } } },
  readFields: (input) => {
    const text = textField("text")(input);
    return text === null ? null : { text };
  },
  badInputReason: "send_status needs text",
  typedFields: {},
  waits: false,
  requestText: "please send status",
};

// Saved before it's taken, unless its text says otherwise.
const KEPT: OutputKind = {
  ...NOTE,
  kind: "kept",
  toolName: "send_kept",
  keepsLatest: true,
  save: async ({ text }, { sessionName, outputId }) => {
    if (text === "refused") return "That can't be kept.";
    if (text === "broken") throw new Error("broken");
    if (text === "stuck") await new Promise(() => {});
    appendFileSync(join(home, "kept.log"), `saved ${sessionName} ${outputId}\n`);
    return null;
  },
};

// How sessions hand off, for the tests that ask for it.
const HANDOFF: OutputKind = {
  ...STATUS,
  kind: "handoff",
  toolName: "save_handoff",
  badInputReason: "save_handoff needs text",
  requestText: "please write your handoff",
};
const isHandoffOn = process.env.FAKE_HANDOFF === "1";

await runSessionRunner({
  home,
  log: { event: () => {}, detail: () => {}, warn: console.warn },
  // A folder named slow… takes a moment to check, so a start can be caught mid-way.
  // One named stuck… never finishes, like a check on a bad disk; one named
  // thread holds a real thread too.
  checkFolder: async (_folderName, path) => {
    if (basename(path).startsWith("stuck")) await new Promise(() => {});
    if (basename(path) === "thread") await readFile(join(path, "pipe"));
    if (basename(path).startsWith("slow")) await Bun.sleep(500);
    return existsSync(path) ? { isAllowed: true } : { isAllowed: false, code: "folder-missing", reason: "That folder isn't there any more" };
  },
  kinds: [NOTE, QUESTION, KEPT, STATUS, ...(isHandoffOn ? [HANDOFF] : [])],
  ...(isHandoffOn && {
    handoff: {
      kind: HANDOFF.kind,
      noteOf: ({ text }) => String(text),
      resumeText: (_fields, notePath, hasMessagesWaiting) => `pick up ${basename(notePath)} ${hasMessagesWaiting ? "then wait" : "and carry on"}`,
    },
  }),
  ...(process.env.FAKE_REPLY_LENGTH === "1" && {
    replyLength: { defaultLevel: 1, levels: [5, 10, 20, null].map((maxWords, index) => ({ maxWords, instructions: `level ${index + 1}` })) },
  }),
  proseTurn: { output: "prose", optional: ["note", "question", "kept"] },
  onSessionEnd: (sessionName) => appendFileSync(join(home, "kept.log"), `ended ${sessionName}\n`),
  claudeCommand: [process.execPath, new URL("./fake-claude.ts", import.meta.url).pathname],
  // Shortened on request, so a test can see a start that never comes.
  ...(process.env.FAKE_START_WAIT_MS && { startLongestWaitMs: Number(process.env.FAKE_START_WAIT_MS) }),
  ...(process.env.FAKE_LINK_SILENCE_MS && { linkSilenceMs: Number(process.env.FAKE_LINK_SILENCE_MS) }),
});
