// Where loops are kept: one file per loop, which whoever starts or edits it
// writes, and one history per loop, which only the checks add to. So an edit
// never overwrites the history, and the checks read each loop again every
// time, so an edit counts from the next run.
import { appendFile, mkdir, readdir, readFile, rename, rm, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Loop, LoopLimit, LoopRun } from "./loop";

// Private: a loop's job can hold anything the program wants to run.
const FOLDER_MODE = 0o700;
const FILE_MODE = 0o600;
const LOOP_SUFFIX = ".json";
const HISTORY_SUFFIX = ".history.jsonl";

export type StoreOptions<Job> = {
  folder: string;
  // The program's own check of a kept job: the job, or null when it isn't one.
  readJob: (value: unknown) => Job | null;
  // Runs before every write, such as a check that the folder above is the program's own.
  beforeWrite?: () => Promise<void>;
};

export type LoopStore<Job> = {
  names: () => Promise<string[]>;
  // Null when there's no loop by that name.
  read: (name: string) => Promise<Loop<Job> | null>;
  save: (loop: Loop<Job>) => Promise<void>;
  // The loop and its history.
  remove: (name: string) => Promise<void>;
  removeAll: () => Promise<void>;
  readHistory: (name: string) => Promise<LoopRun[]>;
  addToHistory: (name: string, runs: readonly LoopRun[]) => Promise<void>;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const parseJsonOrNull = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const readLimit = (value: unknown): LoopLimit | null => {
  if (!isRecord(value)) return null;
  if (isNumber(value.runs)) return { runs: value.runs };
  return isNumber(value.untilMs) ? { untilMs: value.untilMs } : null;
};

const readRun = (value: unknown): LoopRun | null => {
  if (!isRecord(value) || !isNumber(value.atMs)) return null;
  const { atMs, outcome, reason, missedRuns } = value;
  if (outcome === "ran" || outcome === "ended") return { atMs, outcome };
  if (outcome !== "skipped") return null;
  if (reason === "busy" || reason === "unreadable") return { atMs, outcome, reason };
  return reason === "missed" && isNumber(missedRuns) ? { atMs, outcome, reason, missedRuns } : null;
};

// Each run is appended as one line, so a crash mid-append can leave the last
// line cut off, with no "\n" after it. That line is dropped, not an error, or
// the loop could never run again.
const dropCutOffLine = (text: string): string => {
  const finishedLength = text.lastIndexOf("\n") + 1;
  const lastLine = text.slice(finishedLength);
  const isLastLineCutOff = lastLine.trim() !== "" && readRun(parseJsonOrNull(lastLine)) === null;
  return isLastLineCutOff ? text.slice(0, finishedLength) : text;
};

const readLoopShape = <Job>(value: unknown, readJob: (value: unknown) => Job | null): Loop<Job> | null => {
  if (!isRecord(value)) return null;
  const { name, schedule, startedAtMs } = value;
  if (typeof name !== "string" || typeof schedule !== "string" || !isNumber(startedAtMs)) return null;
  const job = readJob(value.job);
  const limit = readLimit(value.limit);
  return job !== null && limit ? { name, job, schedule, limit, startedAtMs } : null;
};

const readIfThere = (path: string): Promise<string | null> =>
  readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });

// The name becomes a file name, so a path like ../secrets must not get through.
const isPlainName = (name: string): boolean => name !== "" && name !== "." && name !== ".." && !/[/\\\0]/.test(name);

export const openLoopStore = <Job>({ folder, readJob, beforeWrite = async () => {} }: StoreOptions<Job>): LoopStore<Job> => {
  const pathFor = (name: string, suffix: string): string => {
    if (!isPlainName(name)) throw new Error(`"${name}" can't be a loop's name`);
    return join(folder, `${name}${suffix}`);
  };
  const loopFile = (name: string) => pathFor(name, LOOP_SUFFIX);
  const historyFile = (name: string) => pathFor(name, HISTORY_SUFFIX);
  const claimFolder = async (): Promise<void> => {
    await beforeWrite();
    await mkdir(folder, { recursive: true, mode: FOLDER_MODE });
  };

  // No file means no loop. A file that can't be read throws, so a broken loop
  // doesn't quietly stop running.
  const read = async (name: string): Promise<Loop<Job> | null> => {
    const text = await readIfThere(loopFile(name));
    if (text === null) return null;
    const loop = readLoopShape(parseJsonOrNull(text), readJob);
    if (!loop) throw new Error(`${loopFile(name)} isn't a loop; fix or delete it`);
    return loop;
  };

  // A new file only this user can read, swapped in whole: a reader never sees
  // half of it, and a link planted at the path is replaced, not written through.
  const save = async (loop: Loop<Job>): Promise<void> => {
    const path = loopFile(loop.name);
    await claimFolder();
    const writing = `${path}.${process.pid}-${crypto.randomUUID()}.writing`;
    try {
      await writeFile(writing, JSON.stringify(loop, null, 2), { mode: FILE_MODE, flag: "wx" });
      await rename(writing, path);
    } finally {
      await rm(writing, { force: true });
    }
  };

  const readHistory = async (name: string): Promise<LoopRun[]> => {
    const text = await readIfThere(historyFile(name));
    if (text === null) return [];
    const lines = dropCutOffLine(text).split("\n").filter((line) => line.trim());
    const runs = lines.map((line) => readRun(parseJsonOrNull(line)));
    if (runs.some((run) => run === null)) throw new Error(`${historyFile(name)} has a line that isn't a run; fix or delete it`);
    return runs as LoopRun[];
  };

  const addToHistory = async (name: string, runs: readonly LoopRun[]): Promise<void> => {
    if (runs.length === 0) return;
    const path = historyFile(name);
    await claimFolder();
    const text = (await readIfThere(path)) ?? "";
    const kept = dropCutOffLine(text);
    if (kept.length < text.length) await truncate(path, Buffer.byteLength(kept));
    // A whole run a crash left without its "\n" gets one, so the next starts its own line.
    const isLastLineOpen = kept !== "" && !kept.endsWith("\n");
    const added = runs.map((run) => `${JSON.stringify(run)}\n`).join("");
    await appendFile(path, isLastLineOpen ? `\n${added}` : added, { mode: FILE_MODE });
  };

  const remove = async (name: string): Promise<void> => {
    await Promise.all([rm(loopFile(name), { force: true }), rm(historyFile(name), { force: true })]);
  };

  const names = async (): Promise<string[]> => {
    const files = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    return files.filter((file) => file.endsWith(LOOP_SUFFIX)).map((file) => file.slice(0, -LOOP_SUFFIX.length));
  };

  const removeAll = (): Promise<void> => rm(folder, { recursive: true, force: true });

  return { names, read, save, remove, removeAll, readHistory, addToHistory };
};
