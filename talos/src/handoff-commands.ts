// When sessions hand off (see talos-shared's handoff.ts), from the talos
// command and from attach's command list.
import { HANDOFF_TIMINGS, LIMITS, changeHandoffSettings, type HandoffSettings } from "talos-shared";
import { askChoice, askText, askYesNo } from "./ask";
import { usageError, type Flags } from "./cli";
import type { SessionsConnection } from "./talos-sessions";

const WHOLE_NUMBER = /^\d+$/;
const RANGES = `--warn takes ${LIMITS.minWarnPercent} to ${LIMITS.maxHandoffPercent} and --at ${LIMITS.minAutoPercent} to ${LIMITS.maxHandoffPercent}, whole numbers, with --warn no higher than --at while auto is on`;

export const describeHandoffSettings = ({ isAuto, warnPercent, autoPercent, timing }: HandoffSettings): string =>
  `warn at ${warnPercent}%, ${isAuto ? `hand off at ${autoPercent}%, ${timing}` : "hand off only when asked"}`;

// What the flags change. Missing ones change nothing.
export const changeFromFlags = ({ auto, warn, at, timing: typedTiming }: Pick<Flags, "auto" | "warn" | "at" | "timing">): Partial<HandoffSettings> => {
  if (auto !== undefined && auto !== "on" && auto !== "off") throw usageError("--auto is on or off", "talos help handoff");
  if ([warn, at].some((typed) => typed !== undefined && !WHOLE_NUMBER.test(typed))) throw usageError(RANGES, "talos help handoff");
  const timing = HANDOFF_TIMINGS.find((known) => known === typedTiming);
  if (typedTiming !== undefined && !timing) throw usageError(`--timing is ${HANDOFF_TIMINGS.join(" or ")}`, "talos help handoff");
  return {
    ...(auto !== undefined && { isAuto: auto === "on" }),
    ...(warn !== undefined && { warnPercent: Number(warn) }),
    ...(at !== undefined && { autoPercent: Number(at) }),
    ...(timing && { timing }),
  };
};

type HandoffSessions = Pick<SessionsConnection, "ensureRunning" | "handoffSettings" | "setHandoffSettings">;

export const runHandoffSettings = async (sessions: HandoffSessions, flags: Flags): Promise<void> => {
  const change = changeFromFlags(flags);
  // The session runner keeps the settings.
  await sessions.ensureRunning();
  const current = await sessions.handoffSettings();
  const settings = Object.keys(change).length > 0 ? changeHandoffSettings(current, change) : current;
  if (!settings) throw usageError(RANGES, "talos help handoff");
  if (settings !== current) await sessions.setHandoffSettings(settings);
  console.log(flags.json ? JSON.stringify(settings, null, 2) : describeHandoffSettings(settings));
};

const askPercent = async (message: string, initial: number, problemWith: (percent: number) => boolean): Promise<number | null> => {
  const typed = await askText(message, String(initial), (text) => (WHOLE_NUMBER.test(text) && !problemWith(Number(text)) ? null : "a whole number the other settings allow"));
  return typed === null ? null : Number(typed);
};

// The line to show after the menu closes, or null when nothing changed.
export const openHandoffMenu = async (sessions: HandoffSessions): Promise<string | null> => {
  const current = await sessions.handoffSettings();
  const isAuto = await askYesNo("Hand off automatically?", current.isAuto);
  const base = changeHandoffSettings(current, { isAuto }) ?? current;
  const isTooHigh = (percent: number) => changeHandoffSettings({ ...base, warnPercent: LIMITS.minWarnPercent }, { autoPercent: percent }) === null;
  const autoPercent = isAuto ? await askPercent("Hand off at (%)", base.autoPercent, isTooHigh) : base.autoPercent;
  if (autoPercent === null) return null;
  const withLimit = { ...base, autoPercent };
  const startWarn = isAuto ? Math.min(base.warnPercent, autoPercent) : base.warnPercent;
  const warnPercent = await askPercent("Warn at (%)", startWarn, (percent) => changeHandoffSettings(withLimit, { warnPercent: percent }) === null);
  if (warnPercent === null) return null;
  const timing = await askChoice("When", [
    { value: "after-task" as const, label: "After the task", ...(base.timing === "after-task" && { hint: "now" }) },
    { value: "mid-task" as const, label: "Mid-task", hint: base.timing === "mid-task" ? "now" : "stops it, then goes on with it" },
  ]);
  if (timing === null) return null;
  const settings = { ...withLimit, warnPercent, timing };
  await sessions.setHandoffSettings(settings);
  return describeHandoffSettings(settings);
};
