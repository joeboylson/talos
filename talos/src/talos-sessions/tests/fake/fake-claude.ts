// A stand-in for Claude Code run headless, for the fake-runner tests: it reads
// JSON lines on its input and writes its stream on its output as Claude Code
// does, links to the runner as talos's mod does (fake-mod.ts), and follows a
// fixed script instead of thinking.
// - "go": a line of text, a note (an output that doesn't wait) and a question.
// - "go2": two questions.
// - the status request: sends a status. In a folder named nosy… it tries Bash
//   first, which talos's mod denies in an asked-for turn.
// - an answer: runs Bash, as a normal turn would.
// - "prompt": a permission question before a Bash call ("go-prompt": a
//   question first, "slow-prompt": 300 ms of work first): allowed, the turn
//   says APPROVED; denied, REFUSED.
// - "rate-limit": a turn that ends on an API error.
// - "deaf": a turn that works for 1 s and ends on its own, interrupted or not.
// - "long": a turn that works for 3 s, unless talos interrupts it.
// - "wake-later": a turn, then at once one Claude Code starts on its own (like
//   a background task's notice), which runs for a second.
// - "fill 90000": says its conversation now holds that many tokens, of 100,000.
//   "fill-long 90000": says so as it starts, then works for 8 s, a line of text
//   every half second, unless talos interrupts it.
// - "/clear": clears the conversation, back to 10,000 tokens. In a folder
//   named unclearing… it doesn't.
// - the handoff request: gives its note. In a folder named failing… that turn
//   ends on an error instead, and in one named slow-note… it takes 2 s.
// - "go-compact": a question, then Claude Code compacting the conversation.
// - "env NAME": says NAME=<its value in this Claude's environment>.
// - "args": says ARGS=<the arguments it was started with, as JSON>.
// - "usage 15 73": reports its usage limits as Claude Code does: five_hour
//   15% and seven_day 73% full.
// - "say-long 12000000": says a text that long, as one stream line.
// Anything else is a message it answers by ending its turn.
// A message that arrives while a turn runs joins it, as in Claude Code: it's
// saved as a "BUSY" line and starts no turn. Each message is noted in
// submits.log as it arrives, with how many before it haven't started
// ("<text> behind <n>"). Every stream line is also saved in transcript.jsonl,
// and every input line in input.jsonl.
// It notes how it was started in starts.log: "--session-id <id>" for a new
// conversation, "--resume <id>" for one carried on (it remembers nothing of it
// but its id). As Claude Code does, it saves a conversation once a message
// goes in (in saved.log), and exits at once on a resume of one it hasn't. With
// FAKE_CLAUDE_FAILS_TO_START set, it exits at once too.
// It saves its process id in claude.pid. In a folder named stubborn… it ignores
// being told to stop; in one named spawner… it starts a process that ignores
// the terminal closing, and saves that one's id in child.pid. In one named
// late… it says it's ready after 1.5 s; in one named mute…, never. In one named
// prompting… it starts a turn on its own with a permission question at once.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { callTalosTool, contextForPrompt, linkLikeTheMod, mayCallTool, stopWith } from "./fake-mod";

// fake-runner.ts gives the status kind this request.
const STATUS_REQUEST = "please send status";
const HANDOFF_REQUEST = "please write your handoff";
const FRESH_TOKENS = 10_000;
const MAX_TOKENS = 100_000;
let tokens = FRESH_TOKENS;
const folderName = basename(process.cwd());
const isFolder = (prefix: string) => folderName.startsWith(prefix);
const transcriptFile = join(process.cwd(), "transcript.jsonl");

const emit = (line: Record<string, unknown>) => {
  const text = JSON.stringify({ uuid: crypto.randomUUID(), session_id: "fake-session", ...line });
  appendFileSync(transcriptFile, `${text}\n`);
  process.stdout.write(`${text}\n`);
};
const saveText = (text: string) => emit({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text }] } });
// Shaped as Claude Code's own result line, which the Agent SDK reads too.
const endTurn = (isError = false) =>
  emit({
    type: "result",
    subtype: isError ? "error_during_execution" : "success",
    is_error: isError,
    duration_ms: 1,
    duration_api_ms: 1,
    num_turns: 1,
    permission_denials: [],
    ...(isError ? { errors: ["the turn ended early"] } : { result: "" }),
  });

// Control requests it sends (permission questions) wait for their answer.
const awaitingAnswers = new Map<string, (response: Record<string, unknown>) => void>();
let requestCount = 0;
const askPermission = (toolUseId: string, tool = "Bash", input: object = { command: "ls" }): Promise<Record<string, unknown>> => {
  const requestId = `perm-request-${++requestCount}`;
  emit({ type: "control_request", request_id: requestId, request: { subtype: "can_use_tool", tool_name: tool, tool_use_id: toolUseId, input } });
  return new Promise((resolve) => awaitingAnswers.set(requestId, resolve));
};

// A call to talos's own tool is the runner's to answer; any other is denied
// while talos asks for one kind of answer. Only talos's tools are saved.
let toolCount = 0;
const callTool = async (toolName: string, input: object, toolUseId = `tool-${++toolCount}`) => {
  if (!toolName.startsWith("mcp__")) return (await mayCallTool(toolName)) ? undefined : saveText(`DENIED ${toolName}`);
  emit({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: toolUseId, name: toolName, input }] } });
  const answer = await callTalosTool(toolName, toolUseId, input);
  const isDenied = typeof answer.result !== "string";
  emit({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: toolUseId, content: String(answer.result ?? answer.deny), is_error: isDenied }] } });
  if (isDenied) saveText(`DENIED ${toolName}`);
};

// Set while a "long" turn runs: an interrupt ends it.
let interruptTurn: (() => void) | null = null;

const runTurnSteps = async (text: string): Promise<boolean> => {
  if (text === "go") {
    saveText("Here is a note, then a question.");
    await callTool("mcp__talos__send_note", { text: "a note" }, "tool-note");
    await callTool("mcp__talos__ask_question", { question: "Which one?", choices: ["A", "B"] }, "tool-question");
  }
  const sayLong = /^say-long (\d+)$/.exec(text);
  if (sayLong) saveText("x".repeat(Number(sayLong[1])));
  const usage = /^usage (\d+) (\d+)$/.exec(text);
  if (usage) {
    const window = (percent: string, resetsAt: number) => ({ utilization: Number(percent) / 100, resetsAt, status: "allowed" });
    const unifiedWindows = { five_hour: window(usage[1]!, 1796855400), seven_day: window(usage[2]!, 1796922000) };
    emit({ type: "rate_limit_event", rate_limit_info: { status: "allowed", resetsAt: 1796855400, rateLimitType: "five_hour", isUsingOverage: false, unifiedWindows } });
  }
  if (text === "args") saveText(`ARGS=${JSON.stringify(process.argv.slice(2))}`);
  if (text.startsWith("env ")) saveText(`${text.slice(4)}=${process.env[text.slice(4)] ?? ""}`);
  if (text.startsWith("keep ")) await callTool("mcp__talos__send_kept", { text: text.slice(5) });
  if (text === "go2") {
    await callTool("mcp__talos__ask_question", { question: "First?", choices: ["A", "B"] });
    await callTool("mcp__talos__ask_question", { question: "Second?", choices: ["C", "D"] });
  }
  if (text === STATUS_REQUEST && isFolder("nosy")) await callTool("Bash", { command: "ls" });
  if (text === STATUS_REQUEST) await callTool("mcp__talos__send_status", { text: "all good" });
  if (text.startsWith("Answer to")) await callTool("Bash", { command: "ls" });
  if (text === "go-compact") {
    await callTool("mcp__talos__ask_question", { question: "Which one?", choices: ["A", "B"] });
    emit({ type: "system", subtype: "compact_boundary" });
  }
  if (text === "go-prompt") await callTool("mcp__talos__ask_question", { question: "Which one?", choices: ["A", "B"] });
  if (text === "slow-prompt") await Bun.sleep(300);
  if (text === "prompt" || text === "go-prompt" || text === "slow-prompt") saveText((await askPermission(`perm-${++toolCount}`)).behavior === "allow" ? "APPROVED" : "REFUSED");
  // A write of this many characters, or two of them asked about at once.
  const big = /^prompt-big(-two)? (\d+)$/.exec(text);
  if (big) {
    const write = (name: string) => askPermission(`big-${name}`, "Write", { file_path: `/${name}`, content: "x".repeat(Number(big[2])) });
    const answers = await Promise.all(big[1] ? [write("first"), write("second")] : [write("first")]);
    saveText(answers.map(({ behavior }) => (behavior === "allow" ? "APPROVED" : "REFUSED")).join(" "));
  }
  if (text === "questions" || text === "bad-questions") {
    const options = [{ label: "Small", description: "fits" }, { label: "Large", description: "" }];
    const input = { questions: text === "questions" ? [{ question: "Which size?", header: "Size", options, multiSelect: false }] : "none" };
    saveText(`GOT ${JSON.stringify(await askPermission(`perm-${++toolCount}`, "AskUserQuestion", input))}`);
  }
  const filled = /^fill(-long)? (\d+)$/.exec(text);
  if (filled) tokens = Number(filled[2]);
  if (text === HANDOFF_REQUEST) {
    if (isFolder("slow-note")) await Bun.sleep(2000);
    if (isFolder("failing")) return true;
    await callTool("mcp__talos__save_handoff", { text: `# Note at ${tokens}` });
  }
  if (filled?.[1]) {
    const interrupted = new Promise<boolean>((resolve) => (interruptTurn = () => resolve(true)));
    const steps = async () => {
      for (let step = 0; step < 16; step += 1) {
        saveText(`step ${step}`);
        await Bun.sleep(500);
      }
      return false;
    };
    const isInterrupted = await Promise.race([steps(), interrupted]);
    interruptTurn = null;
    if (isInterrupted) return true;
  }
  if (text === "deaf") await Bun.sleep(1000);
  if (text === "long") {
    const isInterrupted = await Promise.race([Bun.sleep(3000).then(() => false), new Promise<boolean>((resolve) => (interruptTurn = () => resolve(true)))]);
    interruptTurn = null;
    if (isInterrupted) {
      emit({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "text", text: "[Request interrupted by user]" }] } });
      return true;
    }
  }
  // A turn takes a moment, so a message sent into it would be seen as busy.
  await Bun.sleep(300);
  return text === "rate-limit";
};

// "replies 20 8": a reply of 20 words, and, each time it's sent back, the next:
// a number of words (in a folder named waking…, a turn it starts on its own
// follows, with the same replies), "none" for an empty one, "fail" to end the turn badly, or
// "wait" for an interrupt. "tool-replies ..." says something and runs a tool first.
const runReplies = async (text: string): Promise<boolean> => {
  const [command, ...replies] = text.split(" ");
  appendFileSync(join(process.cwd(), "context.log"), `${await contextForPrompt()}\n`);
  if (command === "tool-replies") {
    saveText("Looking first.");
    emit({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "look", name: "Read", input: { file_path: "a.txt" } }] } });
    emit({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "look", content: "ok" }] } });
  }
  for (const [index, next] of replies.entries()) {
    if (next === "fail") return true;
    if (next === "wait") {
      await new Promise<void>((resolve) => (interruptTurn = resolve));
      interruptTurn = null;
      return true;
    }
    const reply = next === "none" ? "" : Array.from({ length: Number(next) }, () => `try${index + 1}`).join(" ");
    if (reply) saveText(reply);
    const block = await stopWith(reply);
    if (block === null) return false;
    emit({ type: "user", isSynthetic: true, parent_tool_use_id: null, message: { role: "user", content: [{ type: "text", text: `Stop hook feedback:\n${block}` }] } });
  }
  return false;
};

const savedFile = join(process.cwd(), "saved.log");
const savedConversations = (): string[] => (existsSync(savedFile) ? readFileSync(savedFile, "utf8").split("\n").filter(Boolean) : []);
const conversationArg = process.argv.findIndex((arg) => arg === "--session-id" || arg === "--resume");
let conversationId = process.argv[conversationArg + 1] ?? "";

let isTurnRunning = false;
let turns = Promise.resolve();
let messagesNotStarted = 0;

const runTurn = async (text: string, content: unknown) => {
  messagesNotStarted -= 1;
  isTurnRunning = true;
  // Claude Code runs it itself: no message comes back, and no model runs.
  if (text === "/clear") {
    if (!isFolder("unclearing")) {
      tokens = FRESH_TOKENS;
      conversationId = crypto.randomUUID();
      emit({ type: "conversation_reset", new_conversation_id: conversationId, trigger: "clear" });
    }
    endTurn();
    isTurnRunning = false;
    return;
  }
  emit({ type: "user", isReplay: true, parent_tool_use_id: null, message: { role: "user", content } });
  if (!savedConversations().includes(conversationId)) appendFileSync(savedFile, `${conversationId}\n`);
  const isReplies = /^(tool-)?replies /.test(text);
  const isError = isReplies ? await runReplies(text) : await runTurnSteps(text);
  if (!isError && !isReplies) saveText("done");
  endTurn(isError);
  if (isReplies && isFolder("waking")) {
    await runReplies(text);
    endTurn();
  }
  if (text === "wake-later") {
    saveText("a background task finished");
    await Bun.sleep(1000);
    endTurn();
    // A moment before a waiting turn starts, as in Claude Code.
    await Bun.sleep(500);
  }
  isTurnRunning = false;
};

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.flatMap((block) => (block?.type === "text" ? [String(block.text)] : [])).join("\n")
      : "";

const onUserMessage = (content: unknown) => {
  const text = textOf(content).trim();
  appendFileSync(join(process.cwd(), "submits.log"), `${text} behind ${messagesNotStarted}\n`);
  if (isTurnRunning) return saveText(`BUSY ${text}`);
  messagesNotStarted += 1;
  turns = turns.then(() => runTurn(text, content));
};

// Its answer to the start request, given once it's linked.
let takeStartAnswer: (answer: () => void) => void = () => {};
const startAnswer = new Promise<() => void>((resolve) => (takeStartAnswer = resolve));
const onControlRequest = (requestId: string, request: Record<string, unknown>) => {
  const answer = () => process.stdout.write(`${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: requestId, response: {} } })}\n`);
  if (request.subtype === "get_context_usage") {
    const response = { totalTokens: tokens, rawMaxTokens: MAX_TOKENS };
    return void process.stdout.write(`${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: requestId, response } })}\n`);
  }
  if (request.subtype === "initialize") return takeStartAnswer(answer);
  if (request.subtype === "interrupt") interruptTurn?.();
  answer();
};

const onLine = (line: Record<string, unknown>) => {
  if (line.type === "user") return onUserMessage((line.message as { content?: unknown })?.content);
  if (line.type === "control_request") return onControlRequest(String(line.request_id), (line.request ?? {}) as Record<string, unknown>);
  if (line.type === "control_response") {
    const { request_id: requestId, response } = (line.response ?? {}) as { request_id?: string; response?: Record<string, unknown> };
    const answered = requestId ? awaitingAnswers.get(requestId) : undefined;
    if (requestId) awaitingAnswers.delete(requestId);
    answered?.(response ?? {});
  }
};

writeFileSync(join(process.cwd(), "claude.pid"), String(process.pid));
appendFileSync(join(process.cwd(), "starts.log"), `${process.argv.slice(conversationArg, conversationArg + 2).join(" ")}\n`);
const isResumingUnsaved = process.argv[conversationArg] === "--resume" && !savedConversations().includes(conversationId);
if (isResumingUnsaved || process.env.FAKE_CLAUDE_FAILS_TO_START) {
  process.stderr.write(isResumingUnsaved ? `No conversation found with session ID: ${conversationId}\n` : "failed to start\n");
  process.exit(1);
}
writeFileSync(transcriptFile, "");
if (isFolder("stubborn")) for (const signal of ["SIGTERM", "SIGHUP"] as const) process.on(signal, () => {});
if (isFolder("spawner")) {
  const child = Bun.spawn(["sh", "-c", "trap '' HUP TERM; sleep 60"], { stdio: ["ignore", "ignore", "ignore"] });
  writeFileSync(join(process.cwd(), "child.pid"), String(child.pid));
}

// Its input, a line at a time.
void (async () => {
  let unread = "";
  for await (const chunk of Bun.stdin.stream()) {
    const lines = (unread + new TextDecoder().decode(chunk)).split("\n");
    unread = lines.pop() ?? "";
    for (const line of lines.filter((text) => text.trim())) {
      appendFileSync(join(process.cwd(), "input.jsonl"), `${line}\n`);
      onLine(JSON.parse(line));
    }
  }
  process.exit(0);
})();

// The prompting… folder's own turn, under way as it starts: a permission
// question before it says it's ready.
const runPromptingTurn = async () => {
  isTurnRunning = true;
  saveText((await askPermission("perm-0")).behavior === "allow" ? "APPROVED" : "REFUSED");
  endTurn();
  isTurnRunning = false;
};

if (!isFolder("mute")) {
  await linkLikeTheMod();
  if (isFolder("late")) await Bun.sleep(1500);
  const promptingTurn = isFolder("prompting") ? runPromptingTurn() : null;
  await Bun.sleep(promptingTurn ? 100 : 0);
  (await startAnswer)();
  await promptingTurn;
}
