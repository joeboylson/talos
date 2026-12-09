// The pure part of photo-backup: which photos a backup copies, and what's said
// about a run that didn't copy anything.
import type { LoopRun } from "../../index";

// Photos new since the last backup, or changed.
export const photosToCopy = (photos: Record<string, string>, backedUp: Record<string, string>): string[] =>
  Object.keys(photos).filter((name) => backedUp[name] !== photos[name]);

// A run that ran says what it copied itself, so it isn't described here.
export const describeRun = (run: LoopRun): string | null => {
  if (run.outcome === "ended") return "done: the backups reached their end time";
  if (run.outcome !== "skipped") return null;
  if (run.reason === "busy") return "skipped: the last backup is still copying";
  if (run.reason === "missed") return `missed ${run.missedRuns} backups while the lid was shut`;
  return "skipped: the photos folder is gone";
};
