// What the examples share: a fixed start time (so runs are the same every
// time), reading their data, showing usage, and keeping a run.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LimitWindow, Usage, UsageReader } from "../../index";

export const MINUTE_MS = 60_000;
export const START_MS = Date.parse("2026-12-01T21:00:00Z");

const BAR_WIDTH = 20;
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

// Every example's data names a reset in minutes from its start.
export type LimitData = { percent: number; resetsInMinutes: number | null };
export const usageFromData = (limits: Record<string, LimitData>, nowMs: number): Usage => ({
  readAtMs: nowMs,
  limits: Object.fromEntries(
    Object.entries(limits).map(([name, { percent, resetsInMinutes }]) => [name, { percent, resetsAtMs: resetsInMinutes === null ? null : START_MS + resetsInMinutes * MINUTE_MS }]),
  ),
});

// A reader that answers from a table kept by the example, standing in for the service.
export const readerFrom = (usageOf: (name: string) => Usage): UsageReader => async ({ name }) => usageOf(name);

// "2h 10m", "3d 4h", "5m".
export const untilText = (atMs: number, nowMs: number): string => {
  const minutes = Math.max(0, Math.round((atMs - nowMs) / MINUTE_MS));
  const [days, hours, mins] = [Math.floor(minutes / MINUTES_PER_DAY), Math.floor((minutes % MINUTES_PER_DAY) / MINUTES_PER_HOUR), minutes % MINUTES_PER_HOUR];
  if (days > 0) return `${days}d ${hours}h`;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
};

export const clockText = (atMs: number): string => new Date(atMs).toISOString().slice(11, 16);

export const limitText = (name: string, { percent, resetsAtMs }: LimitWindow, nowMs: number): string => {
  const filled = Math.round((Math.min(percent, 100) / 100) * BAR_WIDTH);
  const resets = resetsAtMs === null ? "" : `, resets in ${untilText(resetsAtMs, nowMs)}`;
  return `${name.padEnd(9)} ${"█".repeat(filled)}${"░".repeat(BAR_WIDTH - filled)} ${Math.floor(percent)}%${resets}`;
};

export const keepRun = (folder: string, said: readonly string[], files: Record<string, string> = {}): void => {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "output.txt"), `${said.join("\n")}\n`);
  Object.entries(files).forEach(([name, text]) => writeFileSync(join(folder, name), text));
};
