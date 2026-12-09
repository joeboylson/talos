// `talos sessions <session> attach`: a session's conversation in the
// terminal, as a chat, and a box to type into. Pure: what each entry and each
// state looks like, what a typed message means, and which sent messages still
// wait. attach-screen.ts draws it; attach.ts ties it to the session.
import { callDetailLabel, contextPercent, formatTokens, handoffMessageLabel, isContextHigh, matchWaiting, openDecisionOf, progressPercent, readProgressReport, statusOf, textAsSaved, PROGRESS_KIND_NAME, type ProgressBar, type ProgressReport } from "talos-shared";
import { MARKS, loadingMarks, markOfState } from "./marks";
import { STATUS_KIND } from "./session-outputs";
import { showPath } from "./show-path";
import type { AskedQuestion, CallDetail, QuestionAnswer, SessionEntry, SessionSummary } from "./talos-sessions";

export type AttachAction =
  | { do: "send"; text: string }
  | { do: "answer"; outputId: string; choice: number }
  | { do: "permission"; id: string; isAllowed: boolean }
  | { do: "answer-question"; id: string; answer: QuestionAnswer }
  | { do: "nothing" };

export type PartColor = "green" | "red" | "yellow" | "blue" | "cyan";
export type Part = { text: string; color?: PartColor; isBold?: boolean; isDim?: boolean };
const dim = (text: string): Part => ({ text, isDim: true });

// person: a bubble on the right. claude, question and progress: on the left.
// tool and note: one small line, with no space between two in a row. What the
// person and Claude write is Markdown; imageCount is how many images came with it.
export type Block =
  | { look: "person"; markdown: string; imageCount: number }
  | { look: "claude"; markdown: string }
  | { look: "question" | "progress" | "tool" | "note"; parts: Part[] };
export const noteBlock = (text: string, color?: PartColor): Block => ({ look: "note", parts: [color ? { text, color } : dim(text)] });
export const isSmall = ({ look }: Block): boolean => look === "tool" || look === "note";

// How talos sends a click on a question's choice (see talos-sessions' held.ts).
const ANSWER = /^Answer to [0-9a-f-]{36}: ([\s\S]*)$/;

const BAR_WIDTH = 24;
// Each part rounds to whole cells, but any that's done or being worked on shows
// at least one, and a bar is full only once it's all done.
export const barText = ({ done, doing, total }: Omit<ProgressBar, "label">): string => {
  const cellsFor = (count: number, atLeast: number, atMost: number) => Math.min(Math.max(Math.round((count / total) * BAR_WIDTH), atLeast), atMost);
  const doneCells = done === total ? BAR_WIDTH : cellsFor(done, done > 0 ? 1 : 0, BAR_WIDTH - 1);
  const startedCells = done + doing === total ? BAR_WIDTH : cellsFor(done + doing, doneCells + (doing > 0 ? 1 : 0), BAR_WIDTH - 1);
  return MARKS.done.repeat(doneCells) + MARKS.doing.repeat(Math.max(startedCells - doneCells, 0)) + MARKS.none.repeat(BAR_WIDTH - Math.max(startedCells, doneCells));
};

export const progressParts = ({ bars, counts, notes }: ProgressReport): Part[] => {
  const widthOf = (items: readonly { label: string }[]) => Math.max(0, ...items.map(({ label }) => Bun.stringWidth(label)));
  const padded = (label: string, width: number) => label + " ".repeat(width - Bun.stringWidth(label));
  const [barWidth, noteWidth] = [widthOf(bars), widthOf(notes)];
  const lines: Part[][] = [
    ...(counts.length > 0 ? [[dim(counts.map(({ label, count }) => `${count} ${label}`).join(" · "))]] : []),
    ...bars.map((bar): Part[] => [{ text: `${padded(bar.label, barWidth)} ` }, { text: barText(bar), color: "green" }, dim(` ${bar.done}/${bar.total} ${progressPercent(bar)}%`)]),
    ...notes.map(({ label, text }): Part[] => [dim(`${padded(label, noteWidth)} `), { text }]),
  ];
  return lines.flatMap((parts, index) => (index === 0 ? parts : [{ text: "\n" }, ...parts]));
};

// One entry as a block, or none yet: a tool shows once it has finished, with
// how it went (while it runs, the status line names it).
export const entryBlock = (entry: SessionEntry): Block | null => {
  if (entry.kind === "prompt") {
    // talos's own messages read as what they mean: a status request, a choice.
    if (entry.text === STATUS_KIND.requestText) return noteBlock("asked for a status");
    const handoffLabel = handoffMessageLabel(entry.text);
    if (handoffLabel) return noteBlock(handoffLabel.toLowerCase());
    return { look: "person", markdown: ANSWER.exec(entry.text)?.[1] ?? entry.text, imageCount: entry.imageCount };
  }
  // A shorter reply is taking its place.
  if (entry.kind === "text" && entry.isReplaced) return null;
  if (entry.kind === "text") return { look: "claude", markdown: entry.text };
  if (entry.kind === "tool") {
    if (entry.outcome === "running") return null;
    const mark: Part = entry.outcome === "done" ? { text: "✓", color: "green" } : { text: "✗", color: "red" };
    return { look: "tool", parts: [mark, dim(` ${entry.toolName}${entry.summary ? ` ${entry.summary}` : ""}`)] };
  }
  if (entry.kind === "dropped") return noteBlock(`something here failed its check: ${entry.reason}`);
  const { question, choices } = entry.fields as { question?: unknown; choices?: unknown };
  if (entry.outputKind === "decision" && typeof question === "string" && Array.isArray(choices)) {
    const choiceParts = choices.flatMap((choice, index): Part[] => [{ text: `\n${index + 1}`, color: "yellow" }, { text: ` ${String(choice)}` }]);
    return { look: "question", parts: [{ text: "? ", color: "yellow" }, { text: question, isBold: true }, ...choiceParts] };
  }
  const progress = entry.outputKind === PROGRESS_KIND_NAME ? readProgressReport(entry.fields) : null;
  if (progress) return { look: "progress", parts: progressParts(progress) };
  const { path, caption } = entry.fields;
  if (entry.outputKind === "image" && typeof path === "string" && typeof caption === "string") return noteBlock(`[image] ${caption} ${showPath(path)}`);
  return noteBlock(`[${entry.outputKind}] ${JSON.stringify(entry.fields)}`);
};

// How full the conversation is, and whether it's on its way to a handoff.
const contextParts = ({ context, handoff, handoffSettings }: SessionSummary): Part[] => {
  const used = context && ` · ${contextPercent(context)}% of ${formatTokens(context.maxTokens)}`;
  const stage = handoff && (handoff === "wanted" ? " · hands off after this" : " · handing off");
  return [
    ...(used ? [isContextHigh(context, handoffSettings) ? ({ text: used, color: "yellow" } as const) : dim(used)] : []),
    ...(stage ? [dim(stage)] : []),
  ];
};

// The line under the message box: the session's state, led by its mark as on
// the page, and what it waits on or is running. The marks move while it works.
export const statusParts = (session: SessionSummary, runningTool: string | null = null, canSendNow = false, loadingStep = 0): Part[] => {
  const [ask] = session.permissionAsks ?? [];
  const decision = openDecisionOf(session);
  const isAnswerable = decision !== null && session.isTurnOver !== false;
  const needsYou = ask?.questions ? "answer, or Ctrl-C to stop" : ask ? (ask.details ? "allow? y/n" : "n to deny") : isAnswerable ? `answer 1-${decision.choices.length}` : "needs you";
  const labels: Record<SessionSummary["state"], string> = { "needs-you": needsYou, working: runningTool ?? "working", starting: "starting", idle: "ready" };
  const label = labels[session.state];
  const { mark, color } = markOfState(session.state);
  const isMoving = session.state === "working" || session.state === "starting";
  return [
    { text: isMoving ? loadingMarks(loadingStep) : mark, color },
    dim(` ${label}`),
    ...(session.isSelfStarted && session.state === "working" ? [dim(" · by Claude Code")] : []),
    ...contextParts(session),
    ...(canSendNow ? [dim(" · Tab: send now")] : []),
    ...(session.link === "lost" ? [dim(" · "), { text: "link lost", color: "red" } as const] : []),
  ];
};

// A permission question. It stays above the message box while it waits. What
// the call would do can be long, so it's in the conversation, which scrolls.
export const permissionParts = (tool: string, details: readonly CallDetail[] | null): Part[] =>
  details
    ? [{ text: "? ", color: "yellow" }, { text: `Allow ${tool}?`, isBold: true }, dim(" all of it is above (Page Up)"), { text: " y/n", color: "yellow" }]
    : [{ text: "? ", color: "yellow" }, { text: tool, isBold: true }, dim(" can't all be shown, so it can't be allowed."), { text: " n to deny", color: "yellow" }];

export const callBlock = (tool: string, details: readonly CallDetail[]): Block => ({
  look: "question",
  parts: [
    { text: tool, isBold: true },
    ...details.flatMap(({ name, text }): Part[] => [{ text: `\n${callDetailLabel(tool, name)}\n`, color: "yellow" }, text ? { text } : dim("empty")]),
  ],
});

// One of Claude's own questions at a time, until each has an answer.
export const questionParts = (questions: readonly AskedQuestion[], answered: number): Part[] => {
  const asked = questions[answered];
  if (!asked) return [];
  return [
    { text: "? ", color: "yellow" },
    { text: asked.question, isBold: true },
    ...(questions.length > 1 ? [dim(` (${answered + 1} of ${questions.length})`)] : []),
    ...asked.options.flatMap(({ label, description }, index): Part[] => [
      { text: `\n${index + 1}`, color: "yellow" },
      { text: ` ${label}` },
      ...(description ? [dim(` ${description}`)] : []),
    ]),
    { text: asked.multiSelect ? "\nNumbers (like 1,3) or your own answer" : "\nA number or your own answer", color: "yellow" },
  ];
};

// Options by their numbers, or else the person's own words, so "5" can answer
// "How many?" when there's no option 5.
export const readQuestionAnswer = (text: string, { options, multiSelect }: AskedQuestion): QuestionAnswer => {
  const picked = text.split(",").map((part) => (/^\s*\d+\s*$/.test(part) ? Number(part) - 1 : -1));
  const areOptions = picked.every((choice) => choice >= 0 && choice < options.length) && (multiSelect || picked.length === 1);
  return areOptions ? { choices: [...new Set(picked)] } : { choices: [], text };
};

// The status the session last reported when asked, as the page shows it.
export const reportedStatus = (session: SessionSummary): string | null => {
  const status = statusOf(session);
  return status && `status: ${status.state}${status.note ? ` — ${status.note}` : ""}`;
};

// Claude's own questions take whatever's typed, until each has an answer. A
// permission question takes y or n; an open question takes its choice's
// number; anything else is a message.
export const readTyped = (typed: string, session: SessionSummary, answered = 0): AttachAction => {
  const text = typed.trim();
  if (!text) return { do: "nothing" };
  const [ask] = session.permissionAsks ?? [];
  const asked = ask?.questions?.[answered];
  if (ask && asked) return { do: "answer-question", id: ask.id, answer: readQuestionAnswer(text, asked) };
  if (ask && !ask.questions && /^(y|yes|n|no)$/i.test(text)) return { do: "permission", id: ask.id, isAllowed: /^y/i.test(text) };
  const decision = openDecisionOf(session);
  const choice = Number(text);
  if (decision && Number.isInteger(choice) && choice >= 1 && choice <= decision.choices.length) {
    return { do: "answer", outputId: decision.id, choice: choice - 1 };
  }
  return { do: "send", text };
};

// Ctrl-C stops a running turn; with none running it leaves.
export const isTurnRunning = (session: SessionSummary): boolean => session.state === "working" || (session.state === "needs-you" && session.isTurnOver === false);

// A message sent from here, shown at once. It stays until the session saves it
// and it comes back as an entry. problem: why it couldn't be sent.
export type SentMessage = { requestId: string; text: string; problem?: string };

// Each saved message takes away the first sent one with the same text. One
// marked as failed counts too: it may have gone in before the call failed.
export const withoutSaved = (sent: readonly SentMessage[], saved: readonly SessionEntry[]): readonly SentMessage[] =>
  saved.reduce((left, entry) => {
    if (entry.kind !== "prompt") return left;
    const index = left.findIndex(({ text }) => textAsSaved(text).trim() === entry.text.trim());
    return index === -1 ? left : left.filter((_, at) => at !== index);
  }, sent);

// A message that isn't in the conversation yet. id: it waits for the turn
// that's running, and can be sent now by this id.
export type PendingMessage = { text: string; id?: string; problem?: string };

// What waits in the session, sent from anywhere, then what's on its way from
// here. One that's waiting got there, whatever its send's answer was.
export const pendingMessages = (session: SessionSummary | null, sent: readonly SentMessage[]): PendingMessage[] => {
  const { ownIds, others } = matchWaiting(session?.waitingMessages ?? [], sent.map(({ text }) => text));
  const canSendNow = session !== null && isTurnRunning(session);
  const shown = (text: string, id: string | null | undefined, problem?: string): PendingMessage => ({
    text,
    ...(id && canSendNow && { id }),
    ...(!id && problem && { problem }),
  });
  return [...others.map(({ id, text }) => shown(text, id)), ...sent.map(({ text, problem }, index) => shown(text, ownIds[index], problem))];
};
