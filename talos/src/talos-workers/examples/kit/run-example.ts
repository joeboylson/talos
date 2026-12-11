// Runs an example's worker: live (real Claude Code), record (live, and its
// output saved to the example's recordings/), or replay (the saved output
// played back by a stand-in, no Claude), chosen with MODE. Every mode goes
// through runWorker, so a replay checks the module as much as a live run does.
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runWorker, type WorkerResult, type WorkerTools } from "../../index";

export type ExampleWorker = { message: string; set: WorkerTools; timeoutMs: number };
type Mode = "live" | "record" | "replay";

// The cheapest model: these are small jobs.
const MODEL = "haiku";
const KIT = import.meta.dir;

const readMode = (): Mode => {
  const mode = process.env.MODE || "live";
  if (mode !== "live" && mode !== "record" && mode !== "replay") throw new Error(`MODE must be live, record or replay, not "${mode}"`);
  return mode;
};

// A Claude Code started from inside another would think it's a sub-session.
const isSessionMark = (key: string): boolean => key === "CLAUDECODE" || key === "CLAUDE_PID" || (key.startsWith("CLAUDE_CODE_") && key !== "CLAUDE_CODE_OAUTH_TOKEN");
const ownEnv = (): Record<string, string> =>
  Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined && !isSessionMark(entry[0])));

// A fresh run/ (the last run's is cleared), with its own copy of data/ in
// run/work, which is all the worker may work in. Links are copied as the files
// they point to, so the worker can't reach data/ itself.
export const prepareRun = (exampleFolder: string): string => {
  const work = join(exampleFolder, "run", "work");
  rmSync(join(exampleFolder, "run"), { recursive: true, force: true });
  mkdirSync(join(exampleFolder, "run"), { recursive: true, mode: 0o700 });
  cpSync(join(exampleFolder, "data"), work, { recursive: true, dereference: true });
  return work;
};

// Ids, the run's folder and the example's become stable placeholders, so a
// re-recording's diff shows only what changed (and no one's home folder).
const ID = /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|toolu_[A-Za-z0-9]+|msg_[A-Za-z0-9]+)\b/g;
export const withPlaceholders = (text: string, work: string, exampleFolder: string): string => {
  const ids = new Map<string, string>();
  return text.replaceAll(work, "<run>").replaceAll(exampleFolder, "<example>").replace(ID, (id) => ids.get(id) ?? (ids.set(id, `id-${ids.size + 1}`), ids.get(id)!));
};

export const recordingOf = (exampleFolder: string): string => join(exampleFolder, "recordings", "run.jsonl");

// The recorded run, played back through runWorker. timeoutMs: a test may wait less.
export const replayWorker = (exampleFolder: string, worker: ExampleWorker, timeoutMs = worker.timeoutMs): Promise<WorkerResult> => {
  const recording = recordingOf(exampleFolder);
  if (!existsSync(recording)) throw new Error("no recording yet: run with MODE=record first");
  const work = prepareRun(exampleFolder);
  return runWorker({ ...worker, timeoutMs, command: join(KIT, "replay.sh"), folder: work, env: { PATH: process.env.PATH ?? "", WORKER_REPLAY_FROM: recording } });
};

export const runExampleWorker = async (exampleFolder: string, worker: ExampleWorker): Promise<{ result: WorkerResult; work: string }> => {
  const mode = readMode();
  if (mode === "replay") return { result: await replayWorker(exampleFolder, worker), work: join(exampleFolder, "run", "work") };

  const work = prepareRun(exampleFolder);
  // The real Claude Code: CLAUDE_CODE names one, else `claude` on the path.
  const realCommand = process.env.CLAUDE_CODE || "claude";
  const streamCopy = join(exampleFolder, "run", "stream.jsonl");
  const command = mode === "record" ? join(KIT, "record.sh") : realCommand;
  const env = mode === "record" ? { ...ownEnv(), WORKER_REAL_COMMAND: realCommand, WORKER_RECORD_TO: streamCopy } : ownEnv();
  const result = await runWorker({ ...worker, command, folder: work, env, model: MODEL });
  if (mode === "record" && result.outcome !== "not-started") {
    const recording = recordingOf(exampleFolder);
    mkdirSync(join(exampleFolder, "recordings"), { recursive: true });
    writeFileSync(`${recording}.tmp`, withPlaceholders(readFileSync(streamCopy, "utf8"), work, exampleFolder));
    renameSync(`${recording}.tmp`, recording);
  }
  return { result, work };
};
