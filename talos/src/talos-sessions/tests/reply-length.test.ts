import { expect, test } from "bun:test";
import { checkReplyLength, countWords, maxRewrites, replyLengthProblem, type ReplyLevel } from "../reply-length";

const LEVELS: ReplyLevel[] = [15, 30, 60, 100, 150, 225, 325, 500, 800, null].map((maxWords) => ({ maxWords, instructions: "" }));
const wordsOf = (count: number) => "word ".repeat(count);

test.each([
  ["plain words", "It didn't work, sorry.", 4],
  ["Markdown's marks", "# **Done**\n\n- one\n- two\n\n| a | b |\n|---|---|", 5],
  ["a code block", "Run this:\n\n```\ntalos update --now please\n```\n\nThen wait.", 4],
  ["a block inside a longer one", "Look:\n````\n```\nnot out yet\n```\nstill in\n````\nout", 2],
  ["a tilde block", "a\n~~~sh\n```\nls -la\n~~~\nb", 2],
  ["a block that never closes", "a\n```\nb c d", 1],
  ["code in a line", "Run `talos update` now", 2],
  ["a stray backtick", "It` s fine", 3],
  ["a link's words, not its address", "See [the page](https://example.com/a/b-c) or https://example.com/d", 4],
  ["a language without spaces", "今日は良い天気です", countWords("今日は良い天気です")],
  ["nothing", " \n", 0],
])("words are counted as a person would: %s", (_name, text, words) => {
  expect(countWords(text)).toBe(words);
});

test("a language without spaces isn't one long word", () => {
  expect(countWords("今日は良い天気です")).toBeGreaterThan(2);
});

test("a reply may go a tenth over its limit, and no more", () => {
  expect(checkReplyLength(LEVELS, 3, 0, wordsOf(66))).toEqual({ fits: true });
  expect(checkReplyLength(LEVELS, 3, 0, wordsOf(67))).toEqual({ fits: false, words: 67, level: 3, maxWords: 60 });
  expect(checkReplyLength(LEVELS, 1, 0, wordsOf(16))).toEqual({ fits: true });
  expect(checkReplyLength(LEVELS, 1, 0, wordsOf(17))).toMatchObject({ fits: false });
});

const levelsAskedFor = (chosen: number, words: number): number[] => {
  const askNext = (rewrites: number): number[] => {
    const check = checkReplyLength(LEVELS, chosen, rewrites, wordsOf(words));
    return check.fits ? [] : [check.level, ...askNext(rewrites + 1)];
  };
  return askNext(0);
};

test("the first rewrite gets the same level, and each one after gets the next, so it always ends", () => {
  expect(levelsAskedFor(1, 5000)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(levelsAskedFor(3, 5000)).toEqual([3, 4, 5, 6, 7, 8, 9]);
  expect(levelsAskedFor(9, 5000)).toEqual([9]);
  expect(levelsAskedFor(10, 5000)).toEqual([]);
  expect(levelsAskedFor(1, 5000)).toHaveLength(maxRewrites({ levels: LEVELS, defaultLevel: 3 }));
});

test("a rewrite that already fits the next level up is kept", () => {
  expect(checkReplyLength(LEVELS, 1, 0, wordsOf(30))).toMatchObject({ fits: false, level: 1 });
  expect(checkReplyLength(LEVELS, 1, 1, wordsOf(30))).toEqual({ fits: true });
});

test("levels that couldn't end, or a default that isn't one, are turned down at the start", () => {
  expect(replyLengthProblem({ levels: LEVELS, defaultLevel: 3 })).toBeNull();
  expect(replyLengthProblem({ levels: LEVELS.slice(0, 9), defaultLevel: 3 })).toContain("no limit");
  expect(replyLengthProblem({ levels: [], defaultLevel: 1 })).toContain("no limit");
  expect(replyLengthProblem({ levels: LEVELS, defaultLevel: 11 })).toContain("default");
});
