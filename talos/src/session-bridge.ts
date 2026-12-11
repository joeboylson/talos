// Turns what talos-sessions hands out into talos-shared's shapes before it goes
// to the server and the page. The module knows nothing of talos-shared, so this
// is the one place the two meet.
import type { SessionEntry, SessionSummary } from "talos-shared";
import type { RunnerEvent, SessionEntry as RunnerEntry, SessionSummary as RunnerSummary, UsageLimits } from "./talos-sessions";

export type SharedRunnerEvent =
  | { type: "sessions"; sessions: SessionSummary[] }
  | { type: "session-entries"; sessionId: string; entries: SessionEntry[] }
  | { type: "notice"; sessionId: string; message: string }
  | { type: "message-returned"; sessionId: string; text: string; requestId?: string }
  // Only for the accounts watcher on this machine; never sent on.
  | { type: "usage-limits"; sessionId: string; limits: UsageLimits }
  | { type: "restart-failed"; sessionId: string; reason: string };

// The module's summary is the shared one's general shape; its kinds' fields are
// checked where they're read (talos-shared's statusOf and openDecisionOf).
const toSharedSummary = ({ sessionId, name, folderName, path, state, asks, openOutputs, isTurnOver, link, isSelfStarted, waitingMessages, permissionAsks, latestOutputs, replyLevel, context, handoff, handoffSettings }: RunnerSummary): SessionSummary => ({
  sessionId,
  name,
  folderName,
  path,
  state,
  asks,
  openOutputs,
  ...(isTurnOver !== undefined && { isTurnOver }),
  ...(link && { link }),
  ...(isSelfStarted && { isSelfStarted }),
  ...(waitingMessages && { waitingMessages }),
  ...(permissionAsks && { permissionAsks }),
  ...(latestOutputs && { latestOutputs }),
  ...(replyLevel && { replyLevel }),
  ...(context && { context }),
  ...(handoff && { handoff }),
  ...(handoffSettings && { handoffSettings }),
});

// The same shape on both sides; typed here so a change on either side fails the typecheck.
const toSharedEntry = (entry: RunnerEntry): SessionEntry => entry;

export const toSharedEvent = (runnerEvent: RunnerEvent): SharedRunnerEvent => {
  if (runnerEvent.type === "sessions") return { type: "sessions", sessions: runnerEvent.sessions.map(toSharedSummary) };
  if (runnerEvent.type === "notice" || runnerEvent.type === "message-returned" || runnerEvent.type === "usage-limits" || runnerEvent.type === "restart-failed") return runnerEvent;
  return { type: "session-entries", sessionId: runnerEvent.sessionId, entries: runnerEvent.entries.map(toSharedEntry) };
};
