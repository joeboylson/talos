// Runs one worker: Claude Code started in a folder with one message, run to
// the end, then gone. The impure edge: the process, its pipes and the timers.
import { withOpenFileLimit } from "../talos-utils";
import { workerArgs } from "./args";
import { WORKER_LIMITS } from "./constants";
import type { WorkerCause, WorkerResult, RunWorkerInput } from "./shapes";
import { NOTHING_KEPT, keepLine, keptLines, readWorkerStream, type KeptStream } from "./stream";

type StopReason = Extract<WorkerCause, "timeout" | "killed" | "limit">;

// Each whole line, in order. A line longer than the cap is skipped (its start
// and its rest), so one huge line can't fill memory.
const readLines = async (stream: ReadableStream<Uint8Array>, onLine: (line: string) => void): Promise<void> => {
  const decoder = new TextDecoder();
  let partial = "";
  let isSkippingLine = false;
  for await (const chunk of stream) {
    const pieces = (partial + decoder.decode(chunk, { stream: true })).split("\n");
    partial = pieces.pop() ?? "";
    pieces.forEach((piece, index) => {
      const isRestOfSkipped = index === 0 && isSkippingLine;
      if (!isRestOfSkipped && piece.length <= WORKER_LIMITS.maxLineChars) onLine(piece);
    });
    if (pieces.length > 0) isSkippingLine = false;
    if (partial.length > WORKER_LIMITS.maxLineChars) {
      partial = "";
      isSkippingLine = true;
    }
  }
  if (!isSkippingLine && partial) onLine(partial);
};

const readTail = async (stream: ReadableStream<Uint8Array>): Promise<string> => {
  const decoder = new TextDecoder();
  let tail = "";
  for await (const chunk of stream) tail = (tail + decoder.decode(chunk, { stream: true })).slice(-WORKER_LIMITS.errorTailChars);
  return tail.trim();
};

const secondsSince = (startedAtMs: number): number => Math.round((Date.now() - startedAtMs) / 100) / 10;

export const runWorker = async (input: RunWorkerInput): Promise<WorkerResult> => {
  const startedAtMs = Date.now();
  const toolsOffered = [...input.set.tools];
  const command = Bun.which(input.command, { PATH: input.env.PATH ?? "" });
  if (!command) return { outcome: "not-started", cause: "no-claude", reply: "", turnedDown: [], toolsOffered, usage: null, seconds: 0 };

  const child = Bun.spawn([...withOpenFileLimit(WORKER_LIMITS.maxOpenFiles, "worker"), command, ...workerArgs(input)], {
    cwd: input.folder,
    env: input.env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    // Its own process group, so ending it reaches all it started too.
    detached: true,
  });
  input.onStarted?.(child.pid);

  const signalGroup = (signal: NodeJS.Signals) => {
    try {
      process.kill(-child.pid, signal);
    } catch {
      // The group is already gone.
    }
  };
  const timers: ReturnType<typeof setTimeout>[] = [];
  const killSoon = () => timers.push(setTimeout(() => signalGroup("SIGKILL"), WORKER_LIMITS.exitWaitMs));

  let stopReason: StopReason | null = null;
  const stop = (reason: StopReason) => {
    if (stopReason) return;
    stopReason = reason;
    signalGroup("SIGTERM");
    killSoon();
  };
  timers.push(setTimeout(() => stop("timeout"), input.timeoutMs));
  const onAbort = () => stop("killed");
  input.signal?.addEventListener("abort", onAbort, { once: true });
  if (input.signal?.aborted) onAbort();

  let kept: KeptStream = NOTHING_KEPT;
  const onLine = (line: string) => {
    const hadResult = kept.result !== null;
    kept = keepLine(kept, line);
    if (kept.limitRejected) stop("limit");
    // Its answer is in: it should exit now, and is made to if it doesn't.
    if (!hadResult && kept.result !== null) killSoon();
  };
  const reading = readLines(child.stdout, onLine);
  const readingErrors = readTail(child.stderr);

  // It may be gone before it reads its message; how it ended says the rest.
  try {
    child.stdin.write(input.message);
    await child.stdin.end();
  } catch {}

  await child.exited;
  // Anything it started and left behind.
  signalGroup("SIGKILL");
  // shortcut: a process that leaves the group (setsid) and keeps the pipes open
  // would keep this waiting forever. Workers get no command tools, so none can
  // today; upgrade (stop waiting after a timeout) if workers ever get them.
  const [, errorTail] = await Promise.all([reading, readingErrors]);
  timers.forEach(clearTimeout);
  input.signal?.removeEventListener("abort", onAbort);

  const { limitRejected: _limitRejected, ...read } = readWorkerStream(keptLines(kept));
  const seconds = secondsSince(startedAtMs);
  if (kept.result !== null) return { ...read, toolsOffered, seconds };
  const cause: WorkerCause = stopReason ?? read.cause ?? "crash";
  const errorText = errorTail ? { errorText: errorTail } : {};
  return { ...read, cause, toolsOffered, seconds, ...errorText };
};
