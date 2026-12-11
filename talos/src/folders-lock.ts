// One change to the folder list at a time, across every talos process on the
// machine. Workers' slots and their ended list use this same lock code, each
// with its own lock file. The lock is the operating system's (SQLite takes it
// on an empty file): a frozen change keeps it, however long, and one that
// dies lets go. It never goes by age, so a change that wakes up late can't
// save an old list over a newer one and bring a removed folder back.
import { Database } from "bun:sqlite";
import { FOLDERS_LOCK_FILE, FOLDERS_LOCK_TRY_EVERY_MS, FOLDERS_LOCK_WAIT_MS } from "./constants";
import { claimTalosFolder } from "./talos-folder";

const isBusy = (error: unknown): boolean => error instanceof Error && String(Reflect.get(error, "code")).startsWith("SQLITE_BUSY");

const tryLock = (database: Database): boolean => {
  try {
    database.run("BEGIN EXCLUSIVE");
    return true;
  } catch (error) {
    if (isBusy(error)) return false;
    throw error;
  }
};

const waitForLock = async (database: Database, giveUpAtMs: number, busyText: string): Promise<void> => {
  if (tryLock(database)) return;
  if (performance.now() >= giveUpAtMs) throw new Error(busyText);
  await Bun.sleep(FOLDERS_LOCK_TRY_EVERY_MS);
  return waitForLock(database, giveUpAtMs, busyText);
};

// Waiting happens between tries: SQLite's own wait would stop everything
// else talos does. The file's folder must be there already.
const openLockFile = (path: string): Database => {
  const database = new Database(path);
  database.run("PRAGMA busy_timeout = 0");
  return database;
};

// The lock, held until the database is closed, or null at once if another
// process (or connection) holds it.
export const tryLockFile = (path: string): Database | null => {
  const database = openLockFile(path);
  if (tryLock(database)) return database;
  database.close();
  return null;
};

// The file is never deleted: another process could lock a new one by the same
// name while the first still holds the old. Only SQLite may open it: on Linux,
// closing any other handle on it drops every lock this process has on it.
export const withLockFile = async <T>(path: string, busyText: string, change: () => Promise<T>): Promise<T> => {
  await claimTalosFolder();
  const database = openLockFile(path);
  try {
    await waitForLock(database, performance.now() + FOLDERS_LOCK_WAIT_MS, busyText);
    return await change();
  } finally {
    database.close();
  }
};

export const withFoldersLock = <T>(change: () => Promise<T>): Promise<T> =>
  withLockFile(FOLDERS_LOCK_FILE, "another change to the folders is still running; nothing was changed", change);
