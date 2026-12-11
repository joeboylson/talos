// The session runner's state: the sessions it holds, one record each, and who is
// listening for events. Every other runner file reads and changes sessions here.
import type { ReplyState } from "./reply";
import type { Subprocess } from "bun";
import type { HandoffStage, SentImage, SessionEntry, SessionSummary } from "../shapes";
import { DEFAULT_HANDOFF_SETTINGS } from "../handoff-settings";
import { handoffInput } from "./inputs";
import { createCoalescer } from "../coalescer";
import { encodeRunnerEvent, type LockedSession, type RunnerEvent } from "../client/runner-protocol";
import type { Lane } from "../lanes/lane";
import type { OutputPlacing, Outputs } from "../lanes/outputs";
import type { HeldAnswer } from "../lanes/held";
import { SESSION_LIMITS } from "../limits";

export type ToolEntry = Extract<SessionEntry, { kind: "tool" }>;

// A message from the page waiting for the turn to be over: its text and
// images, its own id, and the page's request id, to give it back by.
export type WaitingMessage = { id: string; text: string; images: readonly SentImage[]; requestId?: string };

// A handoff under way (see handoff.ts). fields: the note the session gave.
// notePath: where it was saved. hasReset: its conversation has been cleared.
export type Handoff = {
  stage: HandoffStage;
  isAutomatic: boolean;
  sinceMs: number;
  fields?: Record<string, unknown>;
  notePath?: string;
  hasReset?: boolean;
};

// A permission question Claude Code put on its stream, waiting for an answer:
// the stream's request, and the whole tool call it's about.
export type WaitingPermission = { requestId: string; toolUseId: string; tool: string; input: unknown };

// A session's link to its mod (see link-server.ts). The token is good for one
// check-in, which gives the secret.
export type SessionLink = {
  token: string;
  isCheckedIn: boolean;
  secret: string | null;
  // When the mod last sent anything (a heartbeat included), on the steady clock.
  lastHeardAtMs: number;
};

export type HeldSession = {
  summary: SessionSummary;
  // Claude Code, run headless: talos writes to its input and reads its stream.
  child: Subprocess<"pipe", "pipe", "pipe">;
  // Messages from the page, oldest first, waiting for the turn to be over: one
  // goes in per turn.
  queuedMessages: WaitingMessage[];
  entries: SessionEntry[];
  // Tools seen in the conversation that haven't ended yet.
  runningTools: Map<string, ToolEntry>;
  waitingPermissions: WaitingPermission[];
  lane: Lane;
  outputs: Outputs;
  // The next number in the conversation, and outputs waiting for their place.
  nextPosition: number;
  placing: OutputPlacing;
  heldAnswers: HeldAnswer[];
  // Which held session this is: a new one started under the same name gets
  // a new one.
  heldId: string;
  link: SessionLink;
  // When it started, on the wall clock: saved with its process group, so a
  // later runner can tell a recent group from a number reused since.
  startedAtMs: number;
  // The session's last turn has ended (its result came), as opposed to "needs
  // you" for a permission question mid-turn. Only then does a message go in:
  // one written mid-turn would join the turn that's running. talos clears it
  // as it writes, so nothing else goes in over it.
  isTurnOver: boolean;
  // talos interrupted the running turn: its end doesn't close a question.
  isInterrupting: boolean;
  reply: ReplyState;
  handoff: Handoff | null;
  // The last one failed or was stopped: none starts by itself until the
  // person's next message.
  isAutoHandoffPaused: boolean;
  // Anything has gone in since it started or was last cleared, and how full
  // the conversation was then (null until it's known).
  hasConversation: boolean;
  freshTokens: number | null;
  contextAskedAtMs: number;
  // The id Claude Code saves its conversation under, which a restart resumes.
  conversationId: string;
  // A restart asked for: the extra env its next Claude Code runs with, once
  // the turn is over (see restartSession). The last one asked for stands.
  restartEnv: Record<string, string> | null;
  // The extra env its Claude Code runs with now; and, while a restart's new
  // one hasn't said it's ready, the env to go back to if it fails.
  env: Record<string, string>;
  restartFallbackEnv: Record<string, string> | null;
  // Being stopped: nothing more goes in, and an asked-for restart never happens.
  isStopping: boolean;
  // What it's locked to, kept for its restarts; stopAtMs: when it's ended,
  // if its lock says. Null for a normal session.
  locked: (LockedSession & { stopAtMs?: number }) | null;
};

export const heldSessions = new Map<string, HeldSession>();
export const eventListeners = new Set<ReadableStreamDefaultController<string>>();
// Sessions whose start (or restart) is under way, by name, so a stop can wait for one; and
// whether the runner is stopping, when it takes no new sessions.
export const startingSessions = new Map<string, Promise<Response>>();
// The mod snapshot sessions load (see mod-snapshot.ts), made at the runner's start.
// Why no session can start, if none can: no tested Claude Code to run.
// The Claude Code version a session's mod must report, when the runner runs
// the pinned copy (a test's stand-in reports its own).
export const runnerState = { handoffSettings: DEFAULT_HANDOFF_SETTINGS, isStopping: false, modSnapshotFolder: "", cannotStartWhy: null as string | null, expectedClaudeVersion: null as string | null };

// Changes a held session only while it's the same instance (same heldId),
// so a loop or read left over from a session that ended never touches a new
// one started under its name.
export const updateHeldSession = (sessionId: string, token: string, change: Partial<HeldSession>) => {
  const session = heldSessions.get(sessionId);
  if (session?.heldId === token) heldSessions.set(sessionId, { ...session, ...change });
};

export const listSessions = (): SessionSummary[] => [...heldSessions.values()].map(({ summary }) => (handoffInput() ? { ...summary, handoffSettings: runnerState.handoffSettings } : summary));

// Sends a chunk to every listener, cutting off one too far behind (it stopped
// reading), so the session runner never holds an unbounded backlog for it.
const sendToListeners = <T>(listeners: Set<ReadableStreamDefaultController<T>>, chunk: T) =>
  listeners.forEach((listener) => {
    const isTooFarBehind = (listener.desiredSize ?? 0) < -SESSION_LIMITS.maxStreamBacklogChunks;
    if (!isTooFarBehind) return listener.enqueue(chunk);
    listeners.delete(listener);
    listener.error(new Error("stopped reading"));
  });

export const broadcast = (runnerEvent: RunnerEvent) => sendToListeners(eventListeners, encodeRunnerEvent(runnerEvent));

// Rapid state and ask changes go out as one session-list update per window, so
// they can't flood the runner → talos → server link. Each update sends the
// latest list.
export const broadcastSessions = createCoalescer(
  () => broadcast({ type: "sessions", sessions: listSessions() }),
  SESSION_LIMITS.sessionsBroadcastCoalesceMs,
);
