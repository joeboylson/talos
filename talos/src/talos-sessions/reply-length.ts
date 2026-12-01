// How long a session's final reply may be, by level: 1 is the shortest. One
// that's too long is sent back to be rewritten. The first rewrite gets the same
// level, and each one after gets the next level up, so it always ends.

// maxWords: null for no limit, which the last level always has. instructions:
// what the session is told with each message at this level.
export type ReplyLevel = { maxWords: number | null; instructions: string };
export type ReplyLengthInput = { levels: readonly ReplyLevel[]; defaultLevel: number };

// A reply a little over still fits: a rewrite for a word or two isn't worth it.
const LEEWAY = 1.1;

// How many times one turn may be sent back, at most.
export const maxRewrites = ({ levels }: ReplyLengthInput): number => levels.length - 1;

export const replyLengthProblem = ({ levels, defaultLevel }: ReplyLengthInput): string | null => {
  if (levels.length === 0 || levels.at(-1)?.maxWords !== null) return "the last reply level needs to have no limit";
  return isLevel(levels, defaultLevel) ? null : "the default reply level isn't one of the levels";
};
export const isLevel = (levels: readonly ReplyLevel[], level: unknown): level is number => Number.isInteger(level) && Number(level) >= 1 && Number(level) <= levels.length;

// Read a line at a time: a pattern over the whole text could be slow on one
// made to be, and stop every session while it ran. An unclosed block runs to
// the end, as Markdown has it.
const withoutCodeBlocks = (text: string): string => {
  let fence: string | null = null;
  const kept = text.split("\n").filter((line) => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === null) {
      fence = mark ?? null;
      return mark === undefined;
    }
    const isClosing = mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark;
    if (isClosing) fence = null;
    return false;
  });
  return kept.join("\n");
};

// Commands, code and addresses don't count, so a short reply can still hold
// one to copy. A link's words do.
const CODE_OR_ADDRESS = /`[^`\n]+`|\]\([^()\s]*\)|https?:\/\/[^\s)]+/g;
const wordFinder = new Intl.Segmenter(undefined, { granularity: "word" });
export const countWords = (text: string): number => {
  const counted = withoutCodeBlocks(text).replace(CODE_OR_ADDRESS, " ");
  let words = 0;
  for (const { isWordLike } of wordFinder.segment(counted)) words += isWordLike ? 1 : 0;
  return words;
};

export type ReplyCheck = { fits: true } | { fits: false; words: number; level: number; maxWords: number };

// rewrites: how many this turn has had. A rewrite that already fits the next
// level up is kept, which saves asking for another one there.
export const checkReplyLength = (levels: readonly ReplyLevel[], chosenLevel: number, rewrites: number, text: string): ReplyCheck => {
  const level = Math.min(chosenLevel + rewrites, levels.length);
  const maxWords = levels[level - 1]?.maxWords ?? null;
  if (maxWords === null) return { fits: true };
  const words = countWords(text);
  return words <= Math.floor(maxWords * LEEWAY) ? { fits: true } : { fits: false, words, level, maxWords };
};

// Claude Code puts what a Stop is sent back with on the stream, after the reply
// it's about. This is how the runner knows its own, and so which reply to hide.
export const SENT_BACK_START = "[Reply too long]";
export const sentBackReason = ({ words, maxWords }: Extract<ReplyCheck, { fits: false }>, { instructions }: ReplyLevel): string =>
  `${SENT_BACK_START} That was ${words} words, and the most is ${maxWords}. Send the whole reply again, shorter, so it makes sense by itself: ` +
  "the person won't see this one. First cut what they didn't ask for. If what they did ask for still doesn't fit, send all of it anyway: " +
  "each time it's too long, you get more room. Never swap it for a note that it doesn't fit. Only write the reply: don't call tools, do more work, or mention its length or rewriting it. " +
  `Don't leave out anything that failed, wasn't done or could cause harm.\n\n${instructions}`;
