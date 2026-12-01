import { expect, test } from "bun:test";
import { DEFAULT_REPLY_LEVEL, REPLY_LEVEL_WORDS } from "talos-shared";
import { REPLY_LENGTH } from "../../reply-levels";

test("sessions are told the limit talos checks at each level, and only the last has none", () => {
  expect(REPLY_LENGTH.defaultLevel).toBe(DEFAULT_REPLY_LEVEL);
  expect(REPLY_LENGTH.levels.map(({ maxWords }) => maxWords)).toEqual([...REPLY_LEVEL_WORDS]);
  REPLY_LENGTH.levels.forEach(({ maxWords, instructions }, index) => {
    expect(instructions).toContain(`level ${index + 1} of 10`);
    expect(instructions).toContain(maxWords === null ? "as long as it needs to be" : `at most ${maxWords} words`);
    if (maxWords !== null) expect(instructions).toContain("Always say so if something failed");
  });
});
