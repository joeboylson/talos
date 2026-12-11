// The lock that keeps each home to one runner: a file with the runner's process id.
import { Database } from "bun:sqlite";
import { readFileSync, statSync } from "node:fs";
import { writeWhole } from "./write-whole";

// Start times are only known to the second, and a record is made a little after.
export const LEADER_START_SLACK_MS = 5_000;

// A turn takes milliseconds, so one this long means something is wrong.
const TURN_WAIT_MS = 5_000;

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

// When the process with this id started (to the second), or null if there's none.
export const startedAtMsOf = (pid: number): number | null => {
  // ps prints the date in the locale's words, which only an English one parses.
  const listed = Bun.spawnSync(["ps", "-o", "lstart=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C" } });
  const startedAtMs = new Date(listed.stdout.toString().trim()).getTime();
  return listed.exitCode === 0 && Number.isFinite(startedAtMs) ? startedAtMs : null;
};

const isHeld = (lockFile: string): boolean => {
  try {
    const holder = Number(readFileSync(lockFile, "utf8"));
    if (!Number.isInteger(holder) || holder <= 0 || !isAlive(holder)) return false;
    const holderStartedAtMs = startedAtMsOf(holder);
    return holderStartedAtMs === null || holderStartedAtMs <= statSync(lockFile).mtimeMs + LEADER_START_SLACK_MS;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
};

// Only one runner holds a home: a second one started at the same moment (two
// programs calling ensureRunning) would delete the first one's sockets. A lock
// left by a runner that died is taken over, and so is one whose number another
// process has since: that one started after the lock was written.
// Looking at the lock and taking it happen in one turn, or two runners could
// both find it free. The turn is the operating system's lock (SQLite takes it
// on an empty file), so a runner that dies lets go. That file is never
// deleted: another runner could lock a new one while this one is still held.
export const takeRunnerLock = (lockFile: string): boolean => {
  const turn = new Database(`${lockFile}.turn`);
  try {
    turn.run(`PRAGMA busy_timeout = ${TURN_WAIT_MS}`);
    turn.run("BEGIN EXCLUSIVE");
    if (isHeld(lockFile)) return false;
    writeWhole(lockFile, String(process.pid));
    return true;
  } finally {
    turn.close();
  }
};

// A lock that's gone or someone else's means this runner's home was deleted or
// taken over: it stops, ending its sessions.
export const holdsLock = (lockFile: string): boolean => {
  try {
    return Number(readFileSync(lockFile, "utf8")) === process.pid;
  } catch {
    return false;
  }
};
