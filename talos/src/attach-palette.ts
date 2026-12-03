// A session's command list: what can be done to it besides sending a message.
// Ctrl+P opens it in attach, and the app opens the same one from its list.
import { REPLY_LEVEL_WORDS, describeReplyLevel } from "talos-shared";
import { askChoice, askYesNo } from "./ask";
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
  { value: "stop", label: "Stop", hint: "end the session" },
] as const;

const openReplyLengthMenu = async (sessions: SessionsConnection, sessionName: string): Promise<string | null> => {
  const current = (await sessions.sessions()).find((session) => session.sessionName === sessionName)?.replyLevel;
  const choices = REPLY_LEVEL_WORDS.map((_, index) => ({ value: index + 1, label: String(index + 1), hint: `${describeReplyLevel(index + 1)}${index + 1 === current ? ", now" : ""}` }));
  const level = await askChoice<number>("Reply length", choices);
  if (level === null) return null;
  const result = await sessions.setReplyLevel(sessionName, level);
  return result.ok ? `reply length: ${level} (${describeReplyLevel(level).toLowerCase()})` : result.reason;
};

const stopFromMenu = async (sessionName: string): Promise<null> => {
  if (await askYesNo(`Stop ${sessionName}? Its conversation ends, and so does its loop if it has one.`, false)) await stopSession(sessionName);
  return null;
};

// The line to show after it closes, or null when nothing happened.
export const openPalette = async (sessions: SessionsConnection, sessionName: string): Promise<string | null> => {
  const chosen = await askChoice<(typeof PALETTE_ITEMS)[number]["value"]>(sessionName, PALETTE_ITEMS);
  if (chosen === null) return null;
  if (chosen === "loop") return openLoopMenu(sessionName);
  if (chosen === "reply-length") return openReplyLengthMenu(sessions, sessionName);
  if (chosen === "handoff-settings") return openHandoffMenu(sessions);
  if (chosen === "open") return openSession(sessionName).then(() => null);
  if (chosen === "stop") return stopFromMenu(sessionName);
  const result = chosen === "status" ? await sessions.ask(sessionName, STATUS_KIND.kind) : await sessions.handOff(sessionName);
  return result.ok ? null : result.reason;
};
