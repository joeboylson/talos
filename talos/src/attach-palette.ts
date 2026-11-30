// Attach's command list, opened with Ctrl+P: what attach can do besides
// typing a message. Each item opens its own menu.
import { askChoice } from "./ask";
import { openHandoffMenu } from "./handoff-commands";
import { openLoopMenu } from "./loops";
import type { SessionsConnection } from "./talos-sessions";

const PALETTE_ITEMS = [
  { value: "loop", label: "Loop", hint: "send a message on a schedule" },
  { value: "handoff", label: "Hand off", hint: "write a note, clear, and pick up from it" },
  { value: "handoff-settings", label: "Handoff settings", hint: "for every session on this machine" },
] as const;

// The line to show after it closes, or null when nothing happened.
export const openPalette = async (sessions: SessionsConnection, sessionName: string): Promise<string | null> => {
  const chosen = await askChoice<(typeof PALETTE_ITEMS)[number]["value"]>("talos", PALETTE_ITEMS);
  if (chosen === "loop") return openLoopMenu(sessionName);
  if (chosen === "handoff-settings") return openHandoffMenu(sessions);
  if (chosen !== "handoff") return null;
  const result = await sessions.handOff(sessionName);
  return result.ok ? null : result.reason;
};
