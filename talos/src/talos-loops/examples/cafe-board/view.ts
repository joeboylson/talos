// The pure part of cafe-board: what a screen shows, and what's said about a
// run that showed nothing.
import type { LoopRun } from "../../index";

// A screen shows one line, whatever the file holds.
export const screenText = (fileText: string): string => fileText.trim().split("\n")[0] ?? "";

// A run that ran says what it showed itself, so it isn't described here.
export const describeRun = (run: LoopRun): string | null => {
  if (run.outcome === "ended") return "done: reached its limit";
  if (run.outcome !== "skipped") return null;
  if (run.reason === "missed") return `missed ${run.missedRuns}`;
  return run.reason === "busy" ? "skipped: busy" : "skipped: no specials file to show";
};
