// How long a session's final reply may be: the most words at each level, from
// 1 (the shortest) to 10 (null: no limit). Each session has its own level.
export const REPLY_LEVEL_WORDS = [15, 30, 60, 100, 150, 225, 325, 500, 800, null] as const;
export const DEFAULT_REPLY_LEVEL = 5;

export const isReplyLevel = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= REPLY_LEVEL_WORDS.length;

export const describeReplyLevel = (level: number): string => {
  const maxWords = REPLY_LEVEL_WORDS[level - 1];
  return maxWords ? `${maxWords} words` : "No limit";
};
