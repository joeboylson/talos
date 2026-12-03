import { useEffect, useState } from "react";
import { RECENT_SESSIONS_STORAGE_KEY, addVisit, parseVisited, type VisitedSession } from "@/recent-sessions";

// Storage can be blocked (private windows): then the list lasts until the page is left.
const readStored = () => {
  try {
    return parseVisited(localStorage.getItem(RECENT_SESSIONS_STORAGE_KEY));
  } catch {
    return [];
  }
};

// Each session opened goes to the top of the list.
export const useRecentSessions = (openSession: VisitedSession | null): VisitedSession[] => {
  const [visited, setVisited] = useState(readStored);
  const { machineName = null, sessionName = null } = openSession ?? {};
  useEffect(() => {
    if (machineName === null || sessionName === null) return;
    setVisited((current) => {
      const next = addVisit(current, { machineName, sessionName });
      try {
        localStorage.setItem(RECENT_SESSIONS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Not saved: see readStored.
      }
      return next;
    });
  }, [machineName, sessionName]);
  return visited;
};
