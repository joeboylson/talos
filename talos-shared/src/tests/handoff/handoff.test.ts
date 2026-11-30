import { expect, test } from "bun:test";
import { HANDOFF_REQUEST_TEXT, HANDOFF_RESUME_START, changeHandoffSettings, contextPercent, formatTokens, handoffMessageLabel, isContextHigh, type HandoffSettings } from "../..";

const settings: HandoffSettings = { isAuto: true, warnPercent: 60, autoPercent: 80, timing: "after-task" };

test("a change keeps the rest, and one that can't be is turned down", () => {
  expect(changeHandoffSettings(settings, { timing: "mid-task" })).toEqual({ ...settings, timing: "mid-task" });
  expect(changeHandoffSettings(settings, { warnPercent: 81 })).toBeNull();
  expect(changeHandoffSettings(settings, { autoPercent: 10 })).toBeNull();
  expect(changeHandoffSettings(settings, { warnPercent: Number.NaN })).toBeNull();
});

test("turning auto on brings down a warning above its limit, unless the warning is being set too", () => {
  const off: HandoffSettings = { ...settings, isAuto: false, warnPercent: 90 };
  expect(changeHandoffSettings(off, { isAuto: true })).toEqual({ ...settings, warnPercent: 80 });
  expect(changeHandoffSettings(off, { isAuto: true, warnPercent: 90 })).toBeNull();
});

test("the warning starts at its limit", () => {
  const at = (usedTokens: number) => isContextHigh({ usedTokens, maxTokens: 1000 }, settings);
  expect([at(599), at(600), isContextHigh({ usedTokens: 999, maxTokens: 1000 }, undefined)]).toEqual([false, true, false]);
  expect(contextPercent({ usedTokens: 34_166, maxTokens: 1_000_000 })).toBe(3);
});

test.each([[950, "950"], [34_166, "34k"], [999_999, "999k"], [1_000_000, "1M"], [1_250_000, "1.2M"]])("%p tokens show as %p", (tokens, shown) => {
  expect(formatTokens(tokens)).toBe(shown);
});

test("only talos's own messages are shown as a handoff", () => {
  expect([HANDOFF_REQUEST_TEXT, `${HANDOFF_RESUME_START}/n.md`, "hand off please"].map(handoffMessageLabel)).toEqual(["Handing off", "Picked up", null]);
});
