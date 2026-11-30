// Sessions this page has asked to start. They're kept outside the dialog, so
// closing it or leaving the page loses nothing, and never sent again by the
// page: the first may have worked, and a second would be another session.
import type { MachineSummary, PlaceAnswer, StartProblem } from "talos-shared";
import { placeKey, type PlaceTarget } from "@/folder-lists";

// starting: no answer yet. started: the machine says so, and its row is on the
// way. ready: the row came, so there's a page to go to. unknown: it may have started.
type StartPhase = "starting" | "started" | "ready" | "failed" | "unknown";
export type SessionStart = {
  requestId: string;
  target: PlaceTarget;
  phase: StartPhase;
  sessionName?: string;
  problem?: StartProblem | "not-connected";
  // Its dialog is open, so nothing else shows how it went.
  isWatched: boolean;
};
export type SessionStarts = Record<string, SessionStart>;

const change = (starts: SessionStarts, requestId: string, changes: Partial<SessionStart>): SessionStarts => {
  const start = starts[requestId];
  return start ? { ...starts, [requestId]: { ...start, ...changes } } : starts;
};

// One at a time in each place: the one still going, or whose "May have
// started" hasn't been dismissed.
export const unsettledStart = (starts: SessionStarts, target: PlaceTarget): SessionStart | undefined =>
  Object.values(starts).find((start) => placeKey(start.target) === placeKey(target) && ["starting", "started", "unknown"].includes(start.phase));

export const beginStart = (starts: SessionStarts, requestId: string, target: PlaceTarget): SessionStarts => ({
  ...starts,
  [requestId]: { requestId, target, phase: "starting", isWatched: true },
});

// Both the answer and the row have to come, in either order. A row that comes
// after the wait ran out still counts.
export const matchStartedRows = (starts: SessionStarts, machines: readonly MachineSummary[] | null): SessionStarts => {
  const hasRow = ({ target, sessionName }: SessionStart): boolean =>
    machines?.find(({ machineId }) => machineId === target.machineId)?.sessions?.some((session) => session.sessionName === sessionName) ?? false;
  return Object.fromEntries(
    Object.entries(starts).map(([id, start]) => [id, (start.phase === "started" || start.phase === "unknown") && start.sessionName && hasRow(start) ? { ...start, phase: "ready" as const } : start]),
  );
};

export const applyStartAnswer = (
  starts: SessionStarts,
  answer: Extract<PlaceAnswer, { type: "session-started" | "start-failed" }>,
  machines: readonly MachineSummary[] | null,
): SessionStarts => {
  const start = starts[answer.requestId];
  // A late answer still settles one that gave up waiting for it.
  if (!start || !["starting", "unknown"].includes(start.phase) || start.sessionName) return starts;
  if (answer.type === "session-started") {
    return matchStartedRows(change(starts, answer.requestId, { phase: "started", sessionName: answer.sessionName }), machines);
  }
  return change(starts, answer.requestId, answer.problem === "unknown" ? { phase: "unknown" } : { phase: "failed", problem: answer.problem });
};

// Never sent, so it surely didn't start.
export const failUnsent = (starts: SessionStarts, requestId: string): SessionStarts => change(starts, requestId, { phase: "failed", problem: "not-connected" });

// Only if it's still in the phase that timed out: an answer may have moved it on.
export const giveUpStart = (starts: SessionStarts, requestId: string, phase: StartPhase): SessionStarts =>
  starts[requestId]?.phase === phase ? change(starts, requestId, { phase: "unknown" }) : starts;

// A dropped connection loses the answers on their way.
export const loseAnswers = (starts: SessionStarts): SessionStarts =>
  Object.keys(starts).reduce((current, requestId) => giveUpStart(current, requestId, "starting"), starts);

export const watchStart = (starts: SessionStarts, requestId: string, isWatched: boolean): SessionStarts => change(starts, requestId, { isWatched });

export const forgetStart = (starts: SessionStarts, requestId: string): SessionStarts => {
  const { [requestId]: _gone, ...rest } = starts;
  return rest;
};

// What went wrong after its dialog closed, shown on the page until it's dismissed.
export const unseenTrouble = (starts: SessionStarts): SessionStart[] =>
  Object.values(starts).filter(({ phase, isWatched }) => !isWatched && (phase === "failed" || phase === "unknown"));

const PROBLEM_TEXT: Record<NonNullable<SessionStart["problem"]>, string> = {
  "not-connected": "Not connected",
  offline: "Offline",
  "not-ready": "Machine not ready",
  "not-allowed": "Not allowed",
  missing: "No such folder",
  invalid: "No such folder",
  unreadable: "Can't open folder",
  slow: "Disk not answering",
  busy: "Busy",
  failed: "Couldn't start",
  "already-running": "Name already in use",
  "too-many-sessions": "Too many sessions",
  "no-claude-code": "Claude Code missing",
  unknown: "May have started",
};
export const describeStart = ({ phase, problem }: SessionStart): string => (phase === "unknown" ? PROBLEM_TEXT.unknown : PROBLEM_TEXT[problem ?? "failed"]);
