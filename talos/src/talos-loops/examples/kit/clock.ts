// A pretend clock, so a day of loops runs in a moment: each wait fires in
// turn, and what it starts is finished before the next. sleep moves the clock
// on without firing anything, as a laptop with its lid shut.
import type { Clock } from "../../index";

type Wait = { atMs: number; act: () => unknown };

export const fakeClock = (startMs: number) => {
  const state: { nowMs: number; waits: readonly Wait[] } = { nowMs: startMs, waits: [] };
  const clock: Clock = {
    now: () => state.nowMs,
    after: (ms, act) => void (state.waits = [...state.waits, { atMs: state.nowMs + ms, act }]),
  };
  const runUntil = async (untilMs: number): Promise<void> => {
    const next = [...state.waits].sort((a, b) => a.atMs - b.atMs)[0];
    if (!next || next.atMs > untilMs) return void (state.nowMs = Math.max(state.nowMs, untilMs));
    state.waits = state.waits.filter((wait) => wait !== next);
    state.nowMs = Math.max(state.nowMs, next.atMs);
    await next.act();
    return runUntil(untilMs);
  };
  const sleep = (ms: number): void => void (state.nowMs += ms);
  return { clock, runUntil, sleep };
};
