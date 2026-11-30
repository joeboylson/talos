import { LIMITS } from "./limits";

// When a machine's sessions hand off: each writes a note, its conversation is
// cleared, and it picks up from the note. Percents are of the conversation's
// most tokens. isAuto: by itself, at autoPercent. timing: once the running
// turn is over, or by stopping it.
export const HANDOFF_TIMINGS = ["after-task", "mid-task"] as const;
export type HandoffTiming = (typeof HANDOFF_TIMINGS)[number];
export type HandoffSettings = { isAuto: boolean; warnPercent: number; autoPercent: number; timing: HandoffTiming };

// wanted: waiting for the turn to end. writing: its note. clearing: its conversation.
export const HANDOFF_STAGES = ["wanted", "writing", "clearing"] as const;
export type HandoffStage = (typeof HANDOFF_STAGES)[number];

export type ContextUse = { usedTokens: number; maxTokens: number };

const isPercent = (value: unknown, min: number): value is number => Number.isInteger(value) && Number(value) >= min && Number(value) <= LIMITS.maxHandoffPercent;

export const readHandoffSettings = (value: unknown): HandoffSettings | null => {
  if (typeof value !== "object" || value === null) return null;
  const [isAuto, warnPercent, autoPercent, foundTiming] = ["isAuto", "warnPercent", "autoPercent", "timing"].map((field) => Reflect.get(value, field));
  const timing = HANDOFF_TIMINGS.find((known) => known === foundTiming);
  const arePercents = isPercent(warnPercent, LIMITS.minWarnPercent) && isPercent(autoPercent, LIMITS.minAutoPercent);
  if (typeof isAuto !== "boolean" || !timing || !arePercents) return null;
  // A warning after the handoff would never be seen.
  return isAuto && warnPercent > autoPercent ? null : { isAuto, warnPercent, autoPercent, timing };
};

// The settings with a change made, or null if they can't be that. Turning auto
// on always works: a warning set above its limit, while it was off, comes down.
export const changeHandoffSettings = (settings: HandoffSettings, change: Partial<HandoffSettings>): HandoffSettings | null => {
  const changed = { ...settings, ...change };
  const isTurningOn = change.isAuto === true && change.warnPercent === undefined;
  return readHandoffSettings(isTurningOn ? { ...changed, warnPercent: Math.min(changed.warnPercent, changed.autoPercent) } : changed);
};

export const readContextUse = (value: unknown): ContextUse | null => {
  const [usedTokens, maxTokens] = ["usedTokens", "maxTokens"].map((field) => (typeof value === "object" && value !== null ? Reflect.get(value, field) : null));
  const isUse = Number.isSafeInteger(usedTokens) && Number.isSafeInteger(maxTokens) && usedTokens >= 0 && maxTokens > 0;
  return isUse ? { usedTokens, maxTokens } : null;
};

export const contextPercent = ({ usedTokens, maxTokens }: ContextUse): number => Math.floor((usedTokens / maxTokens) * 100);

// Whether to warn that the conversation is getting full.
export const isContextHigh = (context: ContextUse, settings: HandoffSettings | undefined): boolean =>
  settings !== undefined && contextPercent(context) >= settings.warnPercent;

// 950, 34k, 1.2M: short enough to sit beside a percent.
const THOUSAND = 1000;
const MILLION = THOUSAND * THOUSAND;
export const formatTokens = (tokens: number): string => {
  if (tokens < THOUSAND) return String(tokens);
  return tokens < MILLION ? `${Math.floor(tokens / THOUSAND)}k` : `${Number((Math.floor(tokens / (MILLION / 10)) / 10).toFixed(1))}M`;
};

// What talos sends a session to hand off, so each side can show it as that
// instead of as the person's words.
export const HANDOFF_REQUEST_TEXT =
  "Your conversation is about to be cleared, to make room. Write the note you'll pick up from by calling save_handoff once. " +
  "If a turn was just stopped, talos stopped it for this, not the person. Do not do anything else.";
export const HANDOFF_RESUME_START = "Your conversation was cleared to make room. Read your handoff note with the Read tool: ";
export const handoffMessageLabel = (text: string): string | null =>
  text === HANDOFF_REQUEST_TEXT ? "Handing off" : text.startsWith(HANDOFF_RESUME_START) ? "Picked up" : null;
