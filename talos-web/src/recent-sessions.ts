// The sessions opened in this browser, newest first, for switching between them.
export type VisitedSession = { machineName: string; sessionId: string };
export const RECENT_SESSIONS_STORAGE_KEY = "talos-recent-sessions";
const MAX_VISITED = 8;

const isSame = (first: VisitedSession, second: VisitedSession) => first.machineName === second.machineName && first.sessionId === second.sessionId;

export const addVisit = (visited: readonly VisitedSession[], session: VisitedSession): VisitedSession[] =>
  [session, ...visited.filter((other) => !isSame(other, session))].slice(0, MAX_VISITED);

// Anything stored that isn't a list of sessions counts as none.
export const parseVisited = (stored: string | null): VisitedSession[] => {
  try {
    const value: unknown = JSON.parse(stored ?? "[]");
    const isVisit = (item: unknown): item is VisitedSession =>
      typeof item === "object" && item !== null && typeof Reflect.get(item, "machineName") === "string" && typeof Reflect.get(item, "sessionId") === "string";
    return Array.isArray(value) ? value.filter(isVisit).slice(0, MAX_VISITED).map(({ machineName, sessionId }) => ({ machineName, sessionId })) : [];
  } catch {
    return [];
  }
};

// Where the pick starts: the one before the open session, as Alt-Tab does.
export const firstPick = (sessions: readonly VisitedSession[], open: VisitedSession | null): number =>
  open && sessions[0] && isSame(sessions[0], open) && sessions.length > 1 ? 1 : 0;

// Each press moves the pick one down, and round to the top after the last.
export const nextPick = (pick: number, count: number): number => (count === 0 ? 0 : (pick + 1) % count);

// The picked session as the list is now, when the wait is over: undefined if
// it ended meanwhile, so nothing opens on "No such session".
export const stillListed = <Session extends VisitedSession>(sessions: readonly Session[], picked: VisitedSession): Session | undefined =>
  sessions.find((session) => isSame(session, picked));
