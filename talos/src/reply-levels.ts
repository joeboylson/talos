// What sessions are told about their replies at each level. talos-sessions
// checks the length; only Claude can tell what's worth keeping.
import { DEFAULT_REPLY_LEVEL, REPLY_LEVEL_WORDS } from "talos-shared";
import type { ReplyLengthInput } from "./talos-sessions";

// Each level can also use what the shorter ones do.
const ADDED = [
  "only the answer",
  "one short reason",
  "a little more of the answer, in 2 or 3 short lines",
  "key details",
  "the main risk",
  "what was and wasn't checked",
  "next steps",
  "other options and tradeoffs",
  "a full explanation",
] as const;

const instructionsFor = (level: number, maxWords: number | null): string => {
  const start = `Reply length, set by the person in talos: level ${level} of ${REPLY_LEVEL_WORDS.length}. It replaces any earlier one. `;
  if (maxWords === null) return `${start}Your reply can be as long as it needs to be.`;
  const notYet = ADDED.slice(level);
  return (
    `${start}Your final reply this turn, the last message before you stop, can be at most ${maxWords} words. ` +
    "Put the answer first, in plain, everyday words, with no jargon, filler or introduction. " +
    `It can include: ${ADDED.slice(0, level).join("; ")}. ${notYet.length > 0 ? `Leave out: ${notYet.join("; ")}, unless the person asks. ` : ""}` +
    "If what the person asked for can't fit, like a whole list, send all of it anyway, with nothing extra: talos makes room for it. " +
    "Always say so if something failed, wasn't done or could cause harm. " +
    "Commands and code don't count, but don't put ordinary words in them. " +
    "This is only about that reply: don't do less work, or shorten files, tool calls or anything else, because of it. Don't mention the limit."
  );
};

export const REPLY_LENGTH: ReplyLengthInput = {
  levels: REPLY_LEVEL_WORDS.map((maxWords, index) => ({ maxWords, instructions: instructionsFor(index + 1, maxWords) })),
  defaultLevel: DEFAULT_REPLY_LEVEL,
};
