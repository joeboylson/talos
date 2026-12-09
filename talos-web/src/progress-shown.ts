import { useSyncExternalStore } from "react";

// Whether progress reports show at all, and which ones were dismissed, kept per
// browser. A dismissed report stays hidden until its session sends a newer one.
export type ProgressShown = { isShown: boolean; dismissed: Record<string, string> };

export const PROGRESS_STORAGE_KEY = "talos-progress";
// The newest dismissals are kept, so ended sessions' don't pile up.
const MAX_DISMISSED = 50;
const SHOWN_ALL: ProgressShown = { isShown: true, dismissed: {} };

// Anything stored that can't be read shows everything.
export const parseProgressShown = (stored: string | null): ProgressShown => {
  try {
    const value: unknown = JSON.parse(stored ?? "null");
    if (typeof value !== "object" || value === null) return SHOWN_ALL;
    const { isShown, dismissed } = value as Record<string, unknown>;
    const isDismissedMap = typeof dismissed === "object" && dismissed !== null && !Array.isArray(dismissed) && Object.values(dismissed).every((id) => typeof id === "string");
    return { isShown: isShown !== false, dismissed: isDismissedMap ? (dismissed as Record<string, string>) : {} };
  } catch {
    return SHOWN_ALL;
  }
};

export const dismissProgress = (shown: ProgressShown, sessionKey: string, progressId: string): ProgressShown => {
  const others = Object.entries(shown.dismissed).filter(([key]) => key !== sessionKey);
  return { ...shown, dismissed: Object.fromEntries([...others, [sessionKey, progressId]].slice(-MAX_DISMISSED)) };
};

export const isProgressVisible = (shown: ProgressShown, sessionKey: string, progressId: string): boolean =>
  shown.isShown && shown.dismissed[sessionKey] !== progressId;

// Storage can be blocked (private windows): then a change lasts until the page is left.
let current: ProgressShown = (() => {
  try {
    return parseProgressShown(localStorage.getItem(PROGRESS_STORAGE_KEY));
  } catch {
    return SHOWN_ALL;
  }
})();
const listeners = new Set<() => void>();

const save = (next: ProgressShown): void => {
  current = next;
  try {
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Not saved: see above.
  }
  listeners.forEach((listener) => listener());
};

// Another tab's change comes as a storage event, so every tab shows the same.
const takeOtherTabs = (event: StorageEvent) => {
  if (event.key !== PROGRESS_STORAGE_KEY) return;
  current = parseProgressShown(event.newValue);
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  if (listeners.size === 0) window.addEventListener("storage", takeOtherTabs);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", takeOtherTabs);
  };
};

export const useProgressShown = () => {
  const shown = useSyncExternalStore(subscribe, () => current, () => current);
  return {
    shown,
    setIsShown: (isShown: boolean) => save({ ...current, isShown }),
    dismiss: (sessionKey: string, progressId: string) => save(dismissProgress(current, sessionKey, progressId)),
  };
};
