// A session's command list: what can be done to it besides sending a message.
// Ctrl+P opens it in attach, and the app opens the same one from its list.
import { REPLY_LEVEL_WORDS, describeReplyLevel, toSessionName } from "talos-shared";
import { askChoice, askText, askYesNo } from "./ask";
import { openHandoffMenu } from "./handoff-commands";
import { openLoopMenu } from "./loops";
import { openSession, stopSession } from "./session-commands";
import { STATUS_KIND } from "./session-outputs";
import type { SessionsConnection } from "./talos-sessions";

const PALETTE_ITEMS = [
  { value: "loop", label: "Loop", hint: "send a message on a schedule" },
  { value: "status", label: "Ask for an update", hint: "how it's going" },
  { value: "reply-length", label: "Reply length", hint: "for this session" },
  { value: "handoff", label: "Hand off", hint: "write a note, clear, and pick up from it" },
  { value: "handoff-settings", label: "Handoff settings", hint: "for every session on this machine" },
  { value: "open", label: "Open on the page" },
  { value: "rename", label: "Rename" },
  { value: "stop", label: "Stop", hint: "end the session" },
] as const;

const openReplyLengthMenu = async (sessions: SessionsConnection, sessionId: string): Promise<string | null> => {
  const current = (await sessions.sessions()).find((session) => session.sessionId === sessionId)?.replyLevel;
  const choices = REPLY_LEVEL_WORDS.map((_, index) => ({ value: index + 1, label: String(index + 1), hint: `${describeReplyLevel(index + 1)}${index + 1 === current ? ", now" : ""}` }));
  const level = await askChoice<number>("Reply length", choices);
  if (level === null) return null;
  const result = await sessions.setReplyLevel(sessionId, level);
  return result.ok ? `reply length: ${level} (${describeReplyLevel(level).toLowerCase()})` : result.reason;
};

const stopFromMenu = async (sessionId: string, name: string): Promise<null> => {
  if (await askYesNo(`Stop ${name}? Its conversation ends, and so does its loop if it has one.`, false)) await stopSession(sessionId, name);
  return null;
};

const renameFromMenu = async (sessions: SessionsConnection, sessionId: string, name: string): Promise<string | null> => {
  const typed = await askText("Name", name, (text) => (toSessionName(text) ? null : "Type a name"));
  if (typed === null || toSessionName(typed) === name) return null;
  const result = await sessions.rename(sessionId, toSessionName(typed));
  return result.ok ? null : result.reason;
};

// The line to show after it closes, or null when nothing happened.
export const openPalette = async (sessions: SessionsConnection, sessionId: string): Promise<string | null> => {
  const name = (await sessions.sessions()).find((session) => session.sessionId === sessionId)?.name ?? sessionId;
  const chosen = await askChoice<(typeof PALETTE_ITEMS)[number]["value"]>(name, PALETTE_ITEMS);
  if (chosen === null) return null;
  if (chosen === "loop") return openLoopMenu(sessionId, name);
  if (chosen === "reply-length") return openReplyLengthMenu(sessions, sessionId);
  if (chosen === "handoff-settings") return openHandoffMenu(sessions);
  if (chosen === "open") return openSession(sessionId).then(() => null);
  if (chosen === "stop") return stopFromMenu(sessionId, name);
  if (chosen === "rename") return renameFromMenu(sessions, sessionId, name);
  const result = chosen === "status" ? await sessions.ask(sessionId, STATUS_KIND.kind) : await sessions.handOff(sessionId);
  return result.ok ? null : result.reason;
};
