// Keeps each session's final reply to its level (see reply-length.ts), and
// shows only the reply that stands.
import { mergeSessionEntries, type SessionEntry } from "../shapes";
import { SESSION_LIMITS } from "../limits";
import { onlyToolOf } from "../lanes/lane";
import { checkReplyLength, isLevel, sentBackReason } from "../reply-length";
import { catalog, log, replyLengthInput } from "./inputs";
import { noSuchSession } from "./refuse";
import { broadcast, broadcastSessions, heldSessions, updateHeldSession, type HeldSession } from "./store";

// A turn's rewrites so far, the entries of the last reply hidden, and whether
// one was let through. hidden comes back if none was. turnStart: the first
// position in this turn, since one Claude Code starts has no message to mark it.
export type ReplyState = { rewrites: number; hidden: readonly SessionEntry[]; isLetThrough: boolean; turnStart: number };
export const NO_REPLY: ReplyState = { rewrites: 0, hidden: [], isLetThrough: false, turnStart: 0 };

const levelOf = (session: HeldSession | undefined) => {
  const levels = replyLengthInput()?.levels;
  const chosen = session?.summary.replyLevel;
  // A turn talos asked for hands back its kind, not a reply.
  return session && levels && chosen !== undefined && onlyToolOf(session.lane, catalog()) === null ? { session, levels, chosen } : null;
};

// What the session is told about its reply, with each message that goes in.
export const replyInstructions = (sessionName: string): string | null => {
  const found = levelOf(heldSessions.get(sessionName));
  return found?.levels[found.chosen - 1]?.instructions ?? null;
};

// Why the reply is sent back, or null to let it through.
export const checkReply = (sessionName: string, text: string): string | null => {
  const found = levelOf(heldSessions.get(sessionName));
  if (!found || found.session.isInterrupting || !text.trim()) return null;
  const { session, levels, chosen } = found;
  const { rewrites } = session.reply;
  const check = checkReplyLength(levels, chosen, rewrites, text);
  updateHeldSession(sessionName, session.heldId, { reply: { ...session.reply, rewrites: check.fits ? rewrites : rewrites + 1, isLetThrough: check.fits } });
  if (check.fits) return null;
  log.detail(`runner: ${sessionName}'s reply was ${check.words} words, over ${check.maxWords}; asked for rewrite ${rewrites + 1}`);
  return sentBackReason(check, levels[check.level - 1]!);
};

const replaceEntries = (sessionName: string, session: HeldSession, changed: SessionEntry[], reply: ReplyState): void => {
  heldSessions.set(sessionName, { ...session, reply, entries: mergeSessionEntries(session.entries, changed, SESSION_LIMITS.maxEntriesKept) });
  if (changed.length > 0) broadcast({ type: "session-entries", sessionName, entries: changed });
};

// Claude Code has said on the stream that it sent the reply back, so the reply
// is the text just before. Anything else (a tool, talos's own tool's hidden
// call, a message) takes a place of its own, which ends it.
export const hideReply = (sessionName: string): void => {
  const session = heldSessions.get(sessionName);
  if (!session || session.reply.rewrites === 0) return;
  const byPosition = new Map(session.entries.map((entry) => [entry.position, entry]));
  const textAt = (position: number): SessionEntry[] => {
    const entry = byPosition.get(position);
    return position >= session.reply.turnStart && entry?.kind === "text" && !entry.isReplaced ? [...textAt(position - 1), entry] : [];
  };
  const hidden = textAt(session.nextPosition - 1);
  if (hidden.length === 0) return;
  replaceEntries(sessionName, session, hidden.map((entry) => ({ ...entry, isReplaced: true }) as SessionEntry), { ...session.reply, hidden });
};

// The turn is over. If it stopped before a rewrite was let through (it was
// interrupted, it failed, or the rewrite was empty), the last reply is shown
// again, so the person still gets their answer.
export const settleReply = (sessionName: string): void => {
  const session = heldSessions.get(sessionName);
  if (!session) return;
  const { hidden, isLetThrough } = session.reply;
  replaceEntries(sessionName, session, isLetThrough ? [] : [...hidden], { ...NO_REPLY, turnStart: session.nextPosition });
};

export const setReplyLevel = (sessionName: string, level: unknown): Response => {
  const levels = replyLengthInput()?.levels;
  if (!levels || !isLevel(levels, level)) return new Response("expected a reply level", { status: 400 });
  const session = heldSessions.get(sessionName);
  if (!session) return noSuchSession(sessionName);
  heldSessions.set(sessionName, { ...session, summary: { ...session.summary, replyLevel: level } });
  broadcastSessions();
  return new Response(null, { status: 204 });
};
