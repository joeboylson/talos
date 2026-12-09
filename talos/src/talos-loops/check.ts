// Checking the kept loops: each one due runs, or is skipped, and what happened
// goes in its history. Every check reads each loop again, so an edit counts
// from the next run.
import { LOOP_LIMITS } from "./limits";
import { checkLoop, type Loop, type LoopRun, type SkipReason } from "./loop";
import type { LoopStore } from "./store";

// gone: what the loop runs on is no more, so the loop ends and is removed.
export type Readiness = "ready" | "busy" | "gone";
// What running a job came to: it ran, or it couldn't (and why).
export type RunResult = "ran" | SkipReason;

export type CheckOptions<Job> = {
  store: LoopStore<Job>;
  lastCheckMs: number;
  nowMs: number;
  // Asked of every loop at every check, before its file is read.
  canRun: (name: string) => Readiness | Promise<Readiness>;
  // Called only for a run that's due now and ready. A throw adds nothing to
  // the history and comes back as that loop's error.
  run: (loop: Loop<Job>) => Promise<RunResult>;
};

// runs: what this check added to the loop's history (empty when nothing was due).
export type LoopReport = { name: string; isGone: true } | { name: string; runs: LoopRun[] } | { name: string; error: unknown };

const checkOneLoop = async <Job>({ store, lastCheckMs, nowMs, canRun, run }: CheckOptions<Job>, name: string): Promise<LoopReport> => {
  const readiness = await canRun(name);
  if (readiness === "gone") {
    await store.remove(name);
    return { name, isGone: true };
  }
  const loop = await store.read(name);
  if (!loop) return { name, runs: [] };
  const history = await store.readHistory(name);
  const check = { loop, history, lastCheckMs, nowMs };
  const runs = checkLoop({ ...check, skipReason: readiness === "busy" ? "busy" : null });
  const isRunning = runs.some((added) => added.outcome === "ran");
  const result = isRunning ? await run(loop) : "ran";
  const recorded = result === "ran" ? runs : checkLoop({ ...check, skipReason: result });
  await store.addToHistory(name, recorded);
  return { name, runs: recorded };
};

// A failing loop comes back as its error, so it can't stop the others.
// Listing the loops can throw.
export const checkLoops = async <Job>(options: CheckOptions<Job>): Promise<LoopReport[]> => {
  const names = await options.store.names();
  return Promise.all(names.map((name) => checkOneLoop(options, name).catch((error: unknown): LoopReport => ({ name, error }))));
};

export type Clock = { now: () => number; after: (ms: number, act: () => unknown) => void };
export const REAL_CLOCK: Clock = { now: () => Date.now(), after: (ms, act) => void setTimeout(act, ms) };

export type RepeatOptions = {
  check: (lastCheckMs: number, nowMs: number) => Promise<void>;
  everyMs?: number;
  clock?: Clock;
};

// Each check starts after the last one ends, so a slow run can't go twice.
// The last check's time only lives in memory: after the machine sleeps, the
// gap since then is how checkLoop finds the runs missed. check shouldn't
// throw; one that does stops the checks and throws out of the timer.
export const repeatChecks = ({ check, everyMs = LOOP_LIMITS.checkEveryMs, clock = REAL_CLOCK }: RepeatOptions): { stop: () => void } => {
  const state = { isStopped: false };
  const checkThenWait = async (lastCheckMs: number): Promise<void> => {
    if (state.isStopped) return;
    const nowMs = clock.now();
    await check(lastCheckMs, nowMs);
    if (!state.isStopped) clock.after(everyMs, () => checkThenWait(nowMs));
  };
  const startedMs = clock.now();
  clock.after(everyMs, () => checkThenWait(startedMs));
  return { stop: () => void (state.isStopped = true) };
};
