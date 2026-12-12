import type { SessionEntry } from "talos-shared";
import { ENTRIES_LOADED_AT_ONCE, ENTRIES_SHOWN_FIRST } from "@/constants";

// Where the shown part of a conversation starts. It's kept as a position, not
// a count from the end, so new entries never push out what's being read. Once
// the entry there is no longer kept, every kept entry is newer, so all show.
export const startOfShown = (entries: readonly SessionEntry[], firstPosition: number | null): number => {
  const start = firstPosition === null ? -1 : entries.findIndex(({ position }) => position >= firstPosition);
  return start === -1 ? Math.max(0, entries.length - ENTRIES_SHOWN_FIRST) : start;
};

// Where the shown part stays fixed: set by the first entries to come, and set
// again when the conversation started over (no entry at or after it), or the
// new conversation would jump there as soon as it grew past it.
export const fixedPosition = (entries: readonly SessionEntry[], firstPosition: number | null): number | null => {
  const isStillThere = firstPosition !== null && entries.some(({ position }) => position >= firstPosition);
  return isStillThere ? firstPosition : (entries[startOfShown(entries, firstPosition)]?.position ?? firstPosition);
};

export const startOfOlder = (start: number): number => Math.max(0, start - ENTRIES_LOADED_AT_ONCE);
