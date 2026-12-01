// Attach's command list, opened with Ctrl+P: what attach can do besides
// typing a message. Each item opens its own menu.
import { askChoice } from "./ask";
import { openHandoffMenu } from "./handoff-commands";
import { openLoopMenu } from "./loops";
import { REPLY_LEVEL_WORDS, describeReplyLevel } from "talos-shared";
import type { SessionsConnection } from "./talos-sessions";

const PALETTE_ITEMS = [
  { value: "loop", label: "Loop", hint: "send a message on a schedule" },
  { value: "reply-length", label: "Reply length", hint: "for this session" },
  { value: "handoff", label: "Hand off", hint: "write a note, clear, and pick up from it" },
  { value: "handoff-settings", label: "Handoff settings", hint: "for every session on this machine" },
] as const;

const openReplyLengthMenu = async (sessions: SessionsConnection, sessionName: string): Promise<string | null> => {
  const current = (await sessions.sessions()).find((session) => session.sessionName === sessionName)?.replyLevel;
  const choices = REPLY_LEVEL_WORDS.map((_, index) => ({ value: index + 1, label: String(index + 1), hint: `${describeReplyLevel(index + 1)}${index + 1 === current ? ", now" : ""}` }));
  const level = await askChoice<number>("Reply length", choices);
  if (level === null) return null;
  const result = await sessions.setReplyLevel(sessionName, level);
  return result.ok ? `reply length: ${level} (${describeReplyLevel(level).toLowerCase()})` : result.reason;
};

// The line to show after it closes, or null when nothing happened.
export const openPalette = async (sessions: SessionsConnection, sessionName: string): Promise<string | null> => {
  const chosen = await askChoice<(typeof PALETTE_ITEMS)[number]["value"]>("talos", PALETTE_ITEMS);
  if (chosen === "loop") return openLoopMenu(sessionName);
  if (chosen === "reply-length") return openReplyLengthMenu(sessions, sessionName);
  if (chosen === "handoff-settings") return openHandoffMenu(sessions);
  if (chosen !== "handoff") return null;
  const result = await sessions.handOff(sessionName);
  return result.ok ? null : result.reason;
};
