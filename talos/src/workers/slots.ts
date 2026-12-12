// At most SLOT_COUNT workers at once on a machine. Each running worker holds a
// slot: an OS lock on its slot's lock file (folders-lock.ts), held by the
// talos that started it for the whole run, and a record of who it is. The
// lock goes when that talos does, however it ends, so a record whose lock
// can be taken is left over, and its Claude Code is killed by the sweep.
import type { Database } from "bun:sqlite";
import { mkdir, rm } from "node:fs/promises";
import { parseJsonOrNull } from "talos-shared";
import { CREDENTIALS_FOLDER_MODE } from "../constants";
import { tryLockFile } from "../folders-lock";
import { claimTalosFolder, readIfThere, writePrivately } from "../talos-folder";
import { WORKERS_FOLDER, SLOT_COUNT, slotLockFile, slotRecordFile, type PermissionSet } from "./constants";

export type FromSession = { claude?: string; talos?: string };
// ownerPid: the talos running it. processGroup: its Claude Code's, once
// started. deadlineMs: when the sweep kills it even with its talos still there.
export type WorkerRecord = {
  slot: number;
  id: string;
  name: string;
  folder: string;
  path: string;
  can: PermissionSet;
  account: string | null;
  ownerPid: number;
  processGroup: number | null;
  startedAtMs: number;
  deadlineMs: number;
  fromSession?: FromSession;
};
export type HeldSlot = { record: WorkerRecord; setProcessGroup: (processGroup: number) => Promise<void>; free: () => Promise<void> };

const SLOTS = Array.from({ length: SLOT_COUNT }, (_, slot) => slot);

export const claimWorkersFolder = async (): Promise<void> => {
  await claimTalosFolder();
  await mkdir(WORKERS_FOLDER, { recursive: true, mode: CREDENTIALS_FOLDER_MODE });
};

const isRecord = (value: unknown): value is WorkerRecord =>
  typeof value === "object" && value !== null && typeof Reflect.get(value, "name") === "string" && typeof Reflect.get(value, "ownerPid") === "number" && typeof Reflect.get(value, "deadlineMs") === "number";

const readRecord = async (slot: number): Promise<WorkerRecord | null> => {
  const read = parseJsonOrNull((await readIfThere(slotRecordFile(slot))) ?? "null");
  return isRecord(read) ? read : null;
};

// True if there was a group to kill. EPERM counts as none: on macOS it's a
// group just killed that still holds zombies, or the id now belongs to
// another user's program.
// shortcut: a group id can be reused once its processes are gone; the sweep
// could then kill another program's. Check the group's start time if that bites.
const killGroup = (processGroup: number | null): boolean => {
  if (processGroup === null || processGroup <= 1) return false;
  try {
    process.kill(-processGroup, "SIGKILL");
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH" || code === "EPERM") return false;
    throw error;
  }
};

// The first slot whose lock can be taken, tried in turn, once each.
const lockFreeSlot = (slot: number): { candidate: number; lock: Database } | null => {
  if (slot >= SLOT_COUNT) return null;
  const lock = tryLockFile(slotLockFile(slot));
  return lock ? { candidate: slot, lock } : lockFreeSlot(slot + 1);
};

// A slot, with no waiting; null if all are held.
export const takeSlot = async (wanted: Omit<WorkerRecord, "slot" | "processGroup">): Promise<HeldSlot | null> => {
  await claimWorkersFolder();
  const slot = lockFreeSlot(0);
  if (!slot) return null;
  const { candidate, lock } = slot;
  // A record here is one whose talos is gone.
  killGroup((await readRecord(candidate))?.processGroup ?? null);
  const record: WorkerRecord = { ...wanted, slot: candidate, processGroup: null };
  await writePrivately(slotRecordFile(candidate), JSON.stringify(record));
  // One write at a time, and none after free, or a freed slot's record would come back.
  let writing = Promise.resolve();
  return {
    record,
    setProcessGroup: (processGroup) => (writing = writing.then(() => writePrivately(slotRecordFile(candidate), JSON.stringify({ ...record, processGroup })))),
    free: async () => {
      await writing.catch(() => undefined);
      await rm(slotRecordFile(candidate), { force: true });
      lock.close();
    },
  };
};

// Kills the Claude Code of every worker whose talos is gone (and frees its
// slot), or that's past its deadline. Says which.
const sweepSlot = async (slot: number, nowMs: number): Promise<string | null> => {
  const record = await readRecord(slot);
  if (!record) return null;
  const lock = tryLockFile(slotLockFile(slot));
  if (!lock) return nowMs > record.deadlineMs && killGroup(record.processGroup) ? record.name : null;
  try {
    killGroup(record.processGroup);
    await rm(slotRecordFile(slot), { force: true });
    return record.name;
  } finally {
    lock.close();
  }
};

export const sweepWorkers = async (nowMs: number): Promise<string[]> => {
  await claimWorkersFolder();
  const swept = await Promise.all(SLOTS.map((slot) => sweepSlot(slot, nowMs)));
  return swept.filter((name): name is string => name !== null);
};

// The workers running now. It runs after a sweep, so every record left is a
// running worker.
export const runningWorkers = async (): Promise<WorkerRecord[]> => {
  const records = await Promise.all(SLOTS.map(readRecord));
  return records.filter((record): record is WorkerRecord => record !== null);
};

export const killWorkerGroup = (record: WorkerRecord): boolean => killGroup(record.processGroup);
