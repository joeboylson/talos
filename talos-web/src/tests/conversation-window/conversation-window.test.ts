import { expect, test } from "bun:test";
import type { SessionEntry } from "talos-shared";
import { ENTRIES_LOADED_AT_ONCE, ENTRIES_SHOWN_FIRST } from "../../constants";
import { fixedPosition, startOfOlder, startOfShown } from "../../conversation-window";

const entriesFrom = (first: number, count: number): SessionEntry[] =>
  Array.from({ length: count }, (_, index) => ({ kind: "text", entryId: `e${first + index}`, position: first + index, text: "hi" }));

test("a conversation opens with its latest entries, or all of a short one", () => {
  expect(startOfShown(entriesFrom(0, 100), null)).toBe(100 - ENTRIES_SHOWN_FIRST);
  expect(startOfShown(entriesFrom(0, 3), null)).toBe(0);
  expect(startOfShown([], null)).toBe(0);
});

test("new entries, and old ones no longer kept, never hide what's shown", () => {
  expect(startOfShown(entriesFrom(0, 130), 90)).toBe(90);
  expect(startOfShown(entriesFrom(50, 100), 90)).toBe(40);
  expect(startOfShown(entriesFrom(95, 100), 90)).toBe(0);
});

test("a conversation that started over opens at its end again", () => {
  expect(startOfShown(entriesFrom(0, 40), 90)).toBe(40 - ENTRIES_SHOWN_FIRST);
});

test("the first entries fix where the shown part starts, and later ones don't move it", () => {
  expect(fixedPosition([], null)).toBeNull();
  expect(fixedPosition(entriesFrom(0, 100), null)).toBe(100 - ENTRIES_SHOWN_FIRST);
  expect(fixedPosition(entriesFrom(0, 130), 90)).toBe(90);
  expect(fixedPosition(entriesFrom(95, 100), 90)).toBe(90);
});

test("a conversation that started over keeps its latest entries shown as it grows past where the old one was", () => {
  const fixed = fixedPosition(entriesFrom(0, 90), 90);
  const grown = entriesFrom(0, 91);
  expect(grown.length - startOfShown(grown, fixed)).toBe(ENTRIES_SHOWN_FIRST + 1);
});

test("older entries load in parts, down to the first", () => {
  expect(startOfOlder(90)).toBe(90 - ENTRIES_LOADED_AT_ONCE);
  expect(startOfOlder(5)).toBe(0);
});
