import type { SessionEntry } from "talos-shared";
import { ENTRIES_LOADED_AT_ONCE, ENTRIES_SHOWN_FIRST } from "@/constants";

// Where the shown part of a conversation starts. It's kept as a position, not
// a count from the end, so new entries never push out what's being read. Once
// the entry there is no longer kept, every kept entry is newer, so all show.
export const startOfShown = (entries: readonly SessionEntry[], firstPosition: number | null): number => {
  const start = firstPosition === null ? -1 : entries.findIndex(({ position }) => position >= firstPosition);
  return start === -1 ? Math.max(0, entries.length - ENTRIES_SHOWN_FIRST) : start;
};

export const startOfOlder = (start: number): number => Math.max(0, start - ENTRIES_LOADED_AT_ONCE);
