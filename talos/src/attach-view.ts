// `talos sessions <session> attach`: a session's conversation in the
// terminal, as a chat, and a box to type into. Pure: what each entry and each
// state looks like, what a typed message means, and which sent messages still
// wait. attach-screen.ts draws it; attach.ts ties it to the session.
import { contextPercent, formatTokens, handoffMessageLabel, isContextHigh, matchWaiting, openDecisionOf, statusOf, textAsSaved } from "talos-shared";
import { STATUS_KIND } from "./session-outputs";
import { showPath } from "./show-path";
import type { SessionEntry, SessionSummary } from "./talos-sessions";

export type AttachAction =
  | { do: "send"; text: string }
  | { do: "answer"; outputId: string; choice: number }
  | { do: "permission"; id: string; isAllowed: boolean }
  | { do: "nothing" };

export type PartColor = "green" | "red" | "yellow" | "blue" | "cyan";
export type Part = { text: string; color?: PartColor; isBold?: boolean; isDim?: boolean };
const dim = (text: string): Part => ({ text, isDim: true });

// person: a bubble on the right. claude and question: on the left. tool and
// note: one small line, with no space between two in a row. What the person
// and Claude write is Markdown; imageCount is how many images came with it.
export type Block =
  | { look: "person"; markdown: string; imageCount: number }
  | { look: "claude"; markdown: string }
  | { look: "question" | "tool" | "note"; parts: Part[] };
export const noteBlock = (text: string, color?: PartColor): Block => ({ look: "note", parts: [color ? { text, color } : dim(text)] });
export const isSmall = ({ look }: Block): boolean => look === "tool" || look === "note";

// How talos sends a click on a question's choice (see talos-sessions' held.ts).
const ANSWER = /^Answer to [0-9a-f-]{36}: ([\s\S]*)$/;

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

// The line under the message box: the session's state, led by its dot as the
// page's badge shows it, and what it waits on or is running.
export const statusParts = (session: SessionSummary, runningTool: string | null = null, canSendNow = false): Part[] => {
  const [ask] = session.permissionAsks ?? [];
  const decision = openDecisionOf(session);
  const isAnswerable = decision !== null && session.isTurnOver !== false;
  const [dot, label]: [Part, string] =
    session.state === "needs-you"
      ? [{ text: "●", color: "yellow" }, ask ? "allow? y/n" : isAnswerable ? `answer 1-${decision.choices.length}` : "needs you"]
      : session.state === "working"
        ? [{ text: "●", color: "blue" }, runningTool ?? "working"]
        : session.state === "starting"
          ? [dim("●"), "starting"]
          : [{ text: "●", color: "green" }, "ready"];
  return [
    dot,
    dim(` ${label}`),
    ...(session.isSelfStarted && session.state === "working" ? [dim(" · by Claude Code")] : []),
    ...contextParts(session),
    ...(canSendNow ? [dim(" · Tab: send now")] : []),
    ...(session.link === "lost" ? [dim(" · "), { text: "link lost", color: "red" } as const] : []),
  ];
};

// A permission question. It stays above the message box while it waits.
export const permissionParts = (tool: string, summary: string): Part[] => [
  { text: "? ", color: "yellow" },
  { text: `Allow ${tool}?`, isBold: true },
  ...(summary ? [dim(` ${summary}`)] : []),
  { text: " y/n", color: "yellow" },
];

// The status the session last reported when asked, as the page shows it.
export const reportedStatus = (session: SessionSummary): string | null => {
  const status = statusOf(session);
  return status && `status: ${status.state}${status.note ? ` — ${status.note}` : ""}`;
};

// A permission question takes y or n; an open question takes its choice's
// number; anything else is a message.
export const readTyped = (typed: string, session: SessionSummary): AttachAction => {
  const text = typed.trim();
  if (!text) return { do: "nothing" };
  const [ask] = session.permissionAsks ?? [];
  if (ask && /^(y|yes|n|no)$/i.test(text)) return { do: "permission", id: ask.id, isAllowed: /^y/i.test(text) };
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
    const index = left.findIndex(({ text }) => textAsSaved(text) === entry.text.trim());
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
