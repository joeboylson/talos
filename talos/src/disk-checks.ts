// Runs disk checks a few at a time. A disk call can't be cancelled: one stuck on
// a bad disk holds a thread of Bun's shared pool until it ends. So a check that
// runs out of time answers "slow" but keeps its slot, and enough threads stay
// free for everything else (like stopping the session runner).
import { availableParallelism } from "node:os";
import { TALOS_LIMITS } from "./limits";

type DiskCheckProblem = "slow" | "busy";
// The check makes one disk call at a time, and asks shouldStop between them.
type DiskCheck<T> = (shouldStop: () => boolean) => Promise<T>;
type DiskCheckOptions = {
  // At most one unfinished check per key (the folder), so one stuck folder
  // can't take every slot.
  key: string;
  // Loading ahead: it always leaves a slot free for clicks (so with one slot it
  // never runs), and stops at its next disk call when a click waits.
  isAhead?: boolean;
  // Less than the usual limit, for a check that comes after another.
  limitMs?: number;
};
type Waiting = DiskCheckOptions & { start: () => void };

// Bun's pool is as big as the CPU count unless one of these changes it.
// The smallest is used: too few slots only means more waiting.
export const threadPoolSize = (env: Record<string, string | undefined>, cpuCount: number): number =>
  Math.min(...[cpuCount, Number(env.UV_THREADPOOL_SIZE), Number(env.GOMAXPROCS)].filter((size) => Number.isInteger(size) && size > 0));

export const diskSlotCount = (poolSize: number): number => Math.max(1, Math.min(TALOS_LIMITS.maxDiskChecks, poolSize - 1));

export const createDiskChecks = (
  slotCount = diskSlotCount(Math.max(2, threadPoolSize(process.env, availableParallelism()))),
  limitMs: number = TALOS_LIMITS.diskCheckMs,
  maxWaiting: number = TALOS_LIMITS.maxWaitingDiskChecks,
) => {
  let runningKeys: string[] = [];
  let waiting: Waiting[] = [];

  const startNext = (): void => {
    if (runningKeys.length >= slotCount) return;
    const ready = waiting.filter(({ key }) => !runningKeys.includes(key));
    const canLoadAhead = runningKeys.length < slotCount - 1;
    const next = ready.find(({ isAhead }) => !isAhead) ?? (canLoadAhead ? ready[0] : undefined);
    if (!next) return;
    waiting = waiting.filter((candidate) => candidate !== next);
    runningKeys = [...runningKeys, next.key];
    next.start();
    startNext();
  };
  const isClickWaiting = (): boolean => waiting.some(({ isAhead }) => !isAhead);

  return <T>(options: DiskCheckOptions, check: DiskCheck<T>): Promise<T | DiskCheckProblem> => {
    // Loading ahead never takes a click's place in the queue.
    const isCounted = ({ isAhead }: Waiting) => options.isAhead || !isAhead;
    if (waiting.filter(isCounted).length >= maxWaiting) return Promise.resolve("busy");
    return new Promise((resolve, reject) => {
      const state = { hasStarted: false, isOver: false };
      const entry: Waiting = {
        ...options,
        start: () => {
          state.hasStarted = true;
          const shouldStop = () => state.isOver || (options.isAhead === true && isClickWaiting());
          void check(shouldStop)
            .then(resolve, reject)
            .finally(() => {
              clearTimeout(timer);
              runningKeys = runningKeys.toSpliced(runningKeys.indexOf(options.key), 1);
              startNext();
            });
        },
      };
      const timer = setTimeout(() => {
        state.isOver = true;
        waiting = waiting.filter((candidate) => candidate !== entry);
        resolve(state.hasStarted ? "slow" : "busy");
      }, options.limitMs ?? limitMs);
      waiting = [...waiting, entry];
      startNext();
    });
  };
};
export type RunDiskCheck = ReturnType<typeof createDiskChecks>;
