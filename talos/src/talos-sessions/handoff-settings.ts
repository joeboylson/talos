// When a session hands off: it writes a note, its conversation is cleared, and
// it picks up from the note. One set of settings for all of a home's sessions.
import { COPIED_LIMITS } from "./limits";

export const HANDOFF_TIMINGS = ["after-task", "mid-task"] as const;
export type HandoffTiming = (typeof HANDOFF_TIMINGS)[number];

// Percents are of the conversation's most tokens. isAuto: hand off by itself at
// autoPercent. timing: once the running turn is over, or by stopping it.
export type HandoffSettings = { isAuto: boolean; warnPercent: number; autoPercent: number; timing: HandoffTiming };
export const DEFAULT_HANDOFF_SETTINGS: HandoffSettings = { isAuto: true, warnPercent: 60, autoPercent: 80, timing: "after-task" };

const isPercent = (value: unknown, min: number): value is number => Number.isInteger(value) && Number(value) >= min && Number(value) <= COPIED_LIMITS.maxHandoffPercent;

export const readHandoffSettings = (value: unknown): HandoffSettings | null => {
  if (typeof value !== "object" || value === null) return null;
  const [isAuto, warnPercent, autoPercent, foundTiming] = ["isAuto", "warnPercent", "autoPercent", "timing"].map((field) => Reflect.get(value, field));
  const timing = HANDOFF_TIMINGS.find((known) => known === foundTiming);
  const arePercents = isPercent(warnPercent, COPIED_LIMITS.minWarnPercent) && isPercent(autoPercent, COPIED_LIMITS.minAutoPercent);
  if (typeof isAuto !== "boolean" || !timing || !arePercents) return null;
  // A warning after the handoff would never be seen.
  return isAuto && warnPercent > autoPercent ? null : { isAuto, warnPercent, autoPercent, timing };
};

export type ContextUse = { usedTokens: number; maxTokens: number };

// A fresh conversation already holds its instructions and tools. If they alone
// reached the limit, handing off would never end, so it has to have grown too.
const LEAST_GROWTH = 2;
export const isHandoffDue = ({ usedTokens, maxTokens }: ContextUse, freshTokens: number, { isAuto, autoPercent }: HandoffSettings): boolean =>
  isAuto && (usedTokens / maxTokens) * 100 >= autoPercent && usedTokens >= freshTokens * LEAST_GROWTH;
