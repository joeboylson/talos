import { expect, test } from "bun:test";
import { LIMITS, matchWaiting } from "../..";

const waiting = (...texts: string[]) => texts.map((text, index) => ({ id: `w${index}`, text }));

test("each message sent from here takes one waiting message with its text; the rest came from elsewhere", () => {
  expect(matchWaiting(waiting("again", "theirs", "again"), ["again", "again", "again"])).toEqual({
    ownIds: ["w0", "w2", null],
    others: [{ id: "w1", text: "theirs" }],
  });
  expect(matchWaiting([], ["on its way"])).toEqual({ ownIds: [null], others: [] });
});

test("a message is matched as it's saved: cleaned, trimmed and cut", () => {
  const long = "x".repeat(LIMITS.maxEntryTextLength + 10);
  expect(matchWaiting(waiting("hi", long.slice(0, LIMITS.maxEntryTextLength)), [" hi\u0007\n", long]).ownIds).toEqual(["w0", "w1"]);
});
