// The ended list: one JSON line per worker that ended, newest last, private.
// Never the message or the reply: only who ran what, where, and how it ended.
import { appendFile, chmod } from "node:fs/promises";
import { parseJsonOrNull } from "talos-shared";
import { CREDENTIALS_FILE_MODE } from "../constants";
import { withLockFile } from "../folders-lock";
import { readIfThere, writePrivately } from "../talos-folder";
import type { WorkerCause, WorkerOutcome } from "../talos-workers";
import { ENDED_FILE, ENDED_KEPT, ENDED_LOCK_FILE, ENDED_SHOWN, ENDED_TRIM_AT, type PermissionSet } from "./constants";
import { claimWorkersFolder, type FromSession } from "./slots";

// Causes talos adds to talos-workers' own: each means talos refused the
// worker before Claude Code started.
export type NotStartedCause = "busy" | "no-room" | "folder";
export type EndedWorker = {
  id: string;
  name: string;
  folder: string;
  can: PermissionSet;
  tools: string[];
  account: string | null;
  model?: string;
  effort?: string;
  startedAt: string;
  endedAt: string;
  outcome: WorkerOutcome;
  cause?: WorkerCause | NotStartedCause;
  turnedDown: number;
  fromSession?: FromSession;
};

const readLines = async (): Promise<string[]> => ((await readIfThere(ENDED_FILE)) ?? "").split("\n").filter((line) => line !== "");

// Appended under a lock, so a trim (rewriting the file) never loses a line
// another talos appends at the same moment.
export const appendEnded = async (ended: EndedWorker): Promise<void> => {
  await claimWorkersFolder();
  await withLockFile(ENDED_LOCK_FILE, "another worker's ending is still being written", async () => {
    await appendFile(ENDED_FILE, `${JSON.stringify(ended)}\n`, { mode: CREDENTIALS_FILE_MODE });
    await chmod(ENDED_FILE, CREDENTIALS_FILE_MODE);
    const lines = await readLines();
    if (lines.length > ENDED_TRIM_AT) await writePrivately(ENDED_FILE, `${lines.slice(-ENDED_KEPT).join("\n")}\n`);
  });
};

const isEnded = (value: unknown): value is EndedWorker => typeof value === "object" && value !== null && typeof Reflect.get(value, "name") === "string";

// Newest first, at most ENDED_SHOWN; with a session, only the workers it
// started (by its Claude Code id or its talos id).
export const readEnded = async (session?: string): Promise<EndedWorker[]> => {
  const all = (await readLines()).map(parseJsonOrNull).filter(isEnded);
  const fromIt = session === undefined ? all : all.filter(({ fromSession }) => fromSession?.claude === session || fromSession?.talos === session);
  return fromIt.slice(-ENDED_SHOWN).reverse();
};
