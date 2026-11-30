// Handing off (see handoff-settings.ts). A session's handoff goes one way:
// - wanted: its turn has to end first.
// - writing: an asked-for turn writes the note, and can do nothing else.
// - clearing: the note is on disk, and only now is the conversation cleared.
// Then a message says where the note is. The note never goes in as a message:
// one counts as the person's own words, and a note can repeat text Claude only
// read somewhere. Anything that goes wrong before clearing clears nothing.
// Messages sent meanwhile wait, and go in after it.
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { steadyNow } from "../constants";
import { DEFAULT_HANDOFF_SETTINGS, isHandoffDue, readHandoffSettings, type ContextUse, type HandoffSettings } from "../handoff-settings";
import { parseJsonOrNull } from "../json";
import { SESSION_LIMITS } from "../limits";
import { contextUsageLine, interruptLine } from "../stream/stream-lines";
import { handoffInput, log, paths } from "./inputs";
import { refuseLinkLost } from "./messages";
import { noSuchSession, refuse } from "./refuse";
import { applyLaneEvent, sendWhenSettled, writeTurn } from "./session-state";
import { broadcast, broadcastSessions, heldSessions, runnerState, updateHeldSession, type Handoff, type HeldSession } from "./store";
import { writeLine } from "./submit";
import { writeWhole } from "./write-whole";

const CLEAR_COMMAND = "/clear";

const setHandoff = (sessionName: string, session: HeldSession, handoff: Handoff | null, changes: Partial<HeldSession> = {}): void => {
  const current = heldSessions.get(sessionName);
  if (current?.heldId !== session.heldId) return;
  const { handoff: _shown, ...summary } = current.summary;
  heldSessions.set(sessionName, { ...current, ...changes, handoff, summary: handoff ? { ...summary, handoff: handoff.stage } : summary });
  broadcastSessions();
};

// Ends the handoff, and an ask for its note. It won't start again by itself
// until the person's next message, so one that keeps failing isn't repeated.
const endHandoff = (sessionName: string, session: HeldSession): void => {
  const wasWriting = session.handoff?.stage === "writing";
  setHandoff(sessionName, session, null, { isAutoHandoffPaused: true });
  if (wasWriting) applyLaneEvent(sessionName, { type: "person-sent" });
};

const failHandoff = (sessionName: string, session: HeldSession, why: string): void => {
  log.warn(`runner: ${sessionName} couldn't hand off: ${why}`);
  endHandoff(sessionName, session);
  broadcast({ type: "notice", sessionName, message: `Couldn't hand off: ${why}` });
  sendWhenSettled(sessionName);
};

// The person stopped the turn. Once clearing has begun it has to finish.
export const cancelHandoff = (sessionName: string): void => {
  const session = heldSessions.get(sessionName);
  if (session?.handoff && session.handoff.stage !== "clearing") endHandoff(sessionName, session);
};

const refusalFor = (session: HeldSession): Response | null => {
  if (!handoffInput()) return refuse("not-now", "Sessions here don't hand off");
  if (session.handoff) return refuse("already-asking", "It's already handing off");
  if (session.summary.link === "lost") return refuseLinkLost();
  if (session.summary.state === "starting" || !session.hasConversation) return refuse("not-now", "It has nothing to hand off yet");
  // A question's answer would mean nothing to the cleared conversation.
  if (session.isTurnOver && session.summary.openOutputs.length > 0) return refuse("not-now", "Answer its question first");
  return null;
};

// A turn waiting on the person's answer, or one talos asked for, isn't stopped.
const canStopTurn = (session: HeldSession): boolean =>
  !session.isTurnOver && !session.isInterrupting && session.waitingPermissions.length === 0 && session.lane.stage === "none";

const startHandoff = (sessionName: string, session: HeldSession, isAutomatic: boolean): Response => {
  const refusal = refusalFor(session);
  if (refusal) return refusal;
  const isStopping = runnerState.handoffSettings.timing === "mid-task" && canStopTurn(session) && writeLine(session, interruptLine(crypto.randomUUID()));
  log.event(`runner: ${sessionName} will hand off${isAutomatic ? " by itself" : ""}`);
  setHandoff(sessionName, session, { stage: "wanted", isAutomatic, sinceMs: steadyNow() }, isStopping ? { isInterrupting: true } : {});
  sendWhenSettled(sessionName);
  return new Response(null, { status: 204 });
};

export const handOffSession = (sessionName: string): Response => {
  const session = heldSessions.get(sessionName);
  return session ? startHandoff(sessionName, session, false) : noSuchSession(sessionName);
};

// Each session's newest notes are kept, for a person to look back at.
const saveNote = (sessionName: string, note: string): string => {
  const folder = join(paths().handoffs, sessionName);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, `${new Date().toISOString().replace(/[:.]/g, "-")}.md`);
  writeWhole(file, `${note.trim()}\n`);
  const notes = readdirSync(folder).filter((name) => name.endsWith(".md")).sort();
  notes.slice(0, -SESSION_LIMITS.maxHandoffNotesKept).forEach((name) => rmSync(join(folder, name), { force: true }));
  return file;
};

const clearConversation = (sessionName: string, session: HeldSession, fields: Record<string, unknown>): void => {
  const input = handoffInput();
  if (!input) return failHandoff(sessionName, session, "sessions here don't hand off");
  let notePath: string;
  try {
    notePath = saveNote(sessionName, input.noteOf(fields));
  } catch (error) {
    log.warn(`runner: couldn't save ${sessionName}'s handoff note: ${error}`);
    return failHandoff(sessionName, session, "its note couldn't be saved, so nothing was cleared");
  }
  setHandoff(sessionName, session, { stage: "clearing", isAutomatic: session.handoff?.isAutomatic ?? false, sinceMs: steadyNow(), notePath, fields });
  applyLaneEvent(sessionName, { type: "settled" });
  const current = heldSessions.get(sessionName);
  if (current && !writeTurn(sessionName, current, CLEAR_COMMAND, [], false)) failHandoff(sessionName, current, "it's ending");
};

const pickUp = (sessionName: string, session: HeldSession, { notePath = "", fields = {} }: Handoff): void => {
  const input = handoffInput();
  setHandoff(sessionName, session, null);
  const current = heldSessions.get(sessionName);
  if (!input || !current) return;
  log.event(`runner: ${sessionName} handed off, with its note at ${notePath}`);
  // What the person sent meanwhile comes before carrying on.
  const text = input.resumeText(fields, notePath, current.queuedMessages.length > 0);
  if (!writeTurn(sessionName, current, text, [], false)) log.warn(`runner: ${sessionName} ended before it could pick up`);
};

// Moves a handoff on, now that the turn is over. False when what's normally
// next should go in instead.
export const stepHandoff = (sessionName: string, session: HeldSession): boolean => {
  const { handoff, lane } = session;
  if (!handoff) return false;
  if (handoff.stage === "wanted") {
    const isWaitingOnPerson = session.heldAnswers.length > 0 || session.summary.openOutputs.length > 0;
    const input = handoffInput();
    if (!input || isWaitingOnPerson || lane.stage === "queued" || lane.stage === "asking") return false;
    setHandoff(sessionName, session, { ...handoff, stage: "writing", sinceMs: steadyNow() });
    if (lane.stage === "answered") applyLaneEvent(sessionName, { type: "settled" });
    if (heldSessions.get(sessionName)?.lane.stage === "none") applyLaneEvent(sessionName, { type: "ask", kind: input.kind });
    return true;
  }
  if (handoff.stage === "writing") {
    if (lane.stage === "queued") applyLaneEvent(sessionName, { type: "settled" });
    else if (lane.stage === "answered" && handoff.fields) clearConversation(sessionName, session, handoff.fields);
    else if (lane.stage === "answered") failHandoff(sessionName, session, "it wrote no note, so nothing was cleared");
    // "none" is between its last ask ending and this one; "asking" ended its
    // turn without a note, and may still give one until the ask runs out.
    return true;
  }
  if (handoff.hasReset) pickUp(sessionName, session, handoff);
  return true;
};

// Its note, from the asked-for turn. The last one it gives stands.
export const takeNote = (sessionName: string, fields: Record<string, unknown>): void => {
  const session = heldSessions.get(sessionName);
  if (session?.handoff?.stage === "writing") updateHeldSession(sessionName, session.heldId, { handoff: { ...session.handoff, fields } });
};

// A turn that fails while it writes the note (a usage limit) won't give one.
export const noteTurnFailed = (sessionName: string): void => {
  const session = heldSessions.get(sessionName);
  const isFailed = session?.handoff?.stage === "writing" && session.lane.stage === "asking" && !session.handoff.fields;
  if (isFailed) failHandoff(sessionName, session, "it stopped with an error, so nothing was cleared");
};

// The conversation was cleared, by a handoff or by the person.
export const noteReset = (sessionName: string): void => {
  const session = heldSessions.get(sessionName);
  if (!session) return;
  const handoff = session.handoff?.stage === "clearing" ? { ...session.handoff, hasReset: true } : session.handoff;
  updateHeldSession(sessionName, session.heldId, { handoff, freshTokens: null, hasConversation: false });
};

export const checkHandoffs = (): void =>
  [...heldSessions.entries()].forEach(([sessionName, session]) => {
    const waitedMs = session.handoff ? steadyNow() - session.handoff.sinceMs : 0;
    if (session.handoff?.stage === "writing" && waitedMs > SESSION_LIMITS.handoffNoteTimeoutMs) failHandoff(sessionName, session, "its note took too long, so nothing was cleared");
    if (session.handoff?.stage === "clearing" && !session.handoff.hasReset && waitedMs > SESSION_LIMITS.handoffClearTimeoutMs) {
      failHandoff(sessionName, session, `it didn't say it was cleared. Its note is at ${session.handoff.notePath}`);
    }
  });

// Asks how full the conversation is. It costs no turn. isSoon: during a turn,
// no more than every few seconds.
export const askContextUse = (sessionName: string, isSoon = false): void => {
  const session = heldSessions.get(sessionName);
  if (!session || (isSoon && steadyNow() - session.contextAskedAtMs < SESSION_LIMITS.contextCheckMs)) return;
  updateHeldSession(sessionName, session.heldId, { contextAskedAtMs: steadyNow() });
  writeLine(session, contextUsageLine(crypto.randomUUID()));
};

export const takeContextUse = (sessionName: string, context: ContextUse): void => {
  const session = heldSessions.get(sessionName);
  if (!session) return;
  const freshTokens = session.freshTokens ?? context.usedTokens;
  const { context: shown } = session.summary;
  const isSame = shown?.usedTokens === context.usedTokens && shown.maxTokens === context.maxTokens;
  updateHeldSession(sessionName, session.heldId, { freshTokens, ...(!isSame && { summary: { ...session.summary, context } }) });
  if (!isSame) broadcastSessions();
  const current = heldSessions.get(sessionName);
  const isDue = current && !current.isAutoHandoffPaused && isHandoffDue(context, freshTokens, runnerState.handoffSettings);
  if (!current || !isDue || refusalFor(current)) return;
  // A turn that can't be stopped yet is tried again at the next reading.
  // Wanted now, it would wait for the turn's end instead.
  const hasToWait = runnerState.handoffSettings.timing === "mid-task" && !current.isTurnOver && !canStopTurn(current);
  if (!hasToWait) startHandoff(sessionName, current, true);
};

export const loadHandoffSettings = (): void => {
  try {
    const saved = readHandoffSettings(parseJsonOrNull(readFileSync(paths().handoffSettings, "utf8")));
    if (!saved) log.warn(`runner: ${paths().handoffSettings} isn't readable settings, so the defaults are used`);
    runnerState.handoffSettings = saved ?? DEFAULT_HANDOFF_SETTINGS;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") log.warn(`runner: couldn't read ${paths().handoffSettings}: ${error}`);
    runnerState.handoffSettings = DEFAULT_HANDOFF_SETTINGS;
  }
};

// Counts from each session's next reading, so a lower limit doesn't hand off
// every idle session at once.
export const setHandoffSettings = (value: unknown): Response => {
  const settings: HandoffSettings | null = readHandoffSettings(value);
  if (!settings) return new Response("expected handoff settings", { status: 400 });
  writeWhole(paths().handoffSettings, JSON.stringify(settings));
  runnerState.handoffSettings = settings;
  // Turned off: one that hasn't begun its note was only the old settings' doing.
  if (!settings.isAuto) {
    heldSessions.forEach((session, sessionName) => {
      if (session.handoff?.stage === "wanted" && session.handoff.isAutomatic) setHandoff(sessionName, session, null);
    });
  }
  broadcastSessions();
  return new Response(null, { status: 204 });
};
