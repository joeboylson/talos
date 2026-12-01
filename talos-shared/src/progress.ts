import { LIMITS } from "./limits";
import type { LoopShown } from "./loops";
import type { SessionState, SessionSummary } from "./sessions";

// How far a session's work has got, as it reported it. Each bar's parts are
// done, being worked on (doing), or not started (the rest of its total).
export type ProgressBar = { label: string; done: number; doing: number; total: number };
export type ProgressReport = {
  bars: ProgressBar[];
  counts: { label: string; count: number }[];
  notes: { label: string; text: string }[];
};
// atMs: when it came, on the machine's clock, as a loop's runs are.
export type SessionProgress = ProgressReport & { id: string; atMs: number };

export const PROGRESS_KIND_NAME = "progress";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isLabel = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= LIMITS.maxProgressLabelLength;
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

const readBar = (value: unknown): ProgressBar | null => {
  if (!isRecord(value)) return null;
  const { label, done, doing = 0, total } = value;
  const areCounts = isCount(done) && isCount(doing) && isCount(total);
  return isLabel(label) && areCounts && total > 0 && done + doing <= total ? { label, done, doing, total } : null;
};
const readCount = (value: unknown): ProgressReport["counts"][number] | null =>
  isRecord(value) && isLabel(value.label) && isCount(value.count) ? { label: value.label, count: value.count } : null;
const readNote = (value: unknown): ProgressReport["notes"][number] | null => {
  if (!isRecord(value) || !isLabel(value.label)) return null;
  const { label, text } = value;
  return typeof text === "string" && text.trim() !== "" && text.length <= LIMITS.maxProgressNoteLength ? { label, text } : null;
};
const readAll = <T>(value: unknown, maxItems: number, readItem: (item: unknown) => T | null): T[] | null => {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const items = value.map(readItem);
  return items.every((item) => item !== null) ? (items as T[]) : null;
};

// The whole report, or null if any of it is wrong: a missing bar would make
// the work look further along than it is.
export const readProgressReport = (value: unknown): ProgressReport | null => {
  if (!isRecord(value)) return null;
  const bars = readAll(value.bars, LIMITS.maxProgressBars, readBar);
  const counts = readAll(value.counts ?? [], LIMITS.maxProgressItems, readCount);
  const notes = readAll(value.notes ?? [], LIMITS.maxProgressItems, readNote);
  return bars && bars.length > 0 && counts && notes ? { bars, counts, notes } : null;
};

export const progressOf = ({ latestOutputs }: Pick<SessionSummary, "latestOutputs">): SessionProgress | null => {
  const latest = latestOutputs?.[PROGRESS_KIND_NAME];
  const report = latest && readProgressReport(latest.fields);
  return report ? { ...report, id: latest.id, atMs: latest.atMs } : null;
};

// 100 only once it's all done, and 0 only while none is.
export const progressPercent = ({ done, total }: Pick<ProgressBar, "done" | "total">): number => {
  if (done === total) return 100;
  return done === 0 ? 0 : Math.min(Math.max(Math.round((done / total) * 100), 1), 99);
};

// All the bars as one, for where there's only room for one.
export const overallProgress = (bars: readonly ProgressBar[]): Omit<ProgressBar, "label"> => {
  const sumOf = (field: "done" | "doing" | "total") => bars.reduce((sum, bar) => sum + bar[field], 0);
  return { done: sumOf("done"), doing: sumOf("doing"), total: sumOf("total") };
};

// Its loop has run since, and that run ended without a report.
export const isProgressOld = ({ atMs }: Pick<SessionProgress, "atMs">, loop: LoopShown | undefined, state: SessionState): boolean => {
  const lastSent = loop?.recentRuns.findLast(({ outcome }) => outcome === "sent");
  return state === "idle" && lastSent !== undefined && atMs < lastSent.atMs;
};
