import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { allowInWindow, type BudgetWindow } from "../budget";

const HOUR_MS = 3_600_000;

describe("allowInWindow", () => {
  const limit = { windowMs: 1000, max: 100 };
  test("allows up to the budget in the window; a dropped message isn't counted, so a small one still fits", () => {
    expect(allowInWindow(undefined, 0, 60, limit)).toEqual({ isAllowed: true, window: { startMs: 0, used: 60 } });
    expect(allowInWindow({ startMs: 0, used: 60 }, 10, 60, limit)).toEqual({ isAllowed: false, window: { startMs: 0, used: 60 } });
    expect(allowInWindow({ startMs: 0, used: 60 }, 10, 40, limit)).toEqual({ isAllowed: true, window: { startMs: 0, used: 100 } });
  });

  test("the budget resets after the window", () => {
    expect(allowInWindow({ startMs: 0, used: 100 }, 1500, 80, limit)).toEqual({ isAllowed: true, window: { startMs: 1500, used: 80 } });
  });

  // NTP or a person can move the clock back: a window from "after now" mustn't hold for the whole jump.
  test("a budget used up before a clock jump back starts fresh", () => {
    const used = { startMs: Date.now(), used: 1000 };
    expect(allowInWindow(used, used.startMs + 10, 10, { windowMs: 1000, max: 1000 }).isAllowed).toBe(false);
    expect(allowInWindow(used, used.startMs - HOUR_MS, 10, { windowMs: 1000, max: 1000 }).isAllowed).toBe(true);
  });

  test("rule: a window never holds more than its budget, and lasts one window", () => {
    const rule = { windowMs: 1000, max: 500 };
    const step = fc.record({ waitMs: fc.oneof(fc.nat({ max: 50 }), fc.integer({ min: 990, max: 1010 })), size: fc.nat({ max: 600 }) });
    fc.assert(
      fc.property(fc.array(step, { maxLength: 200 }), (steps) => {
        let nowMs = 0;
        let window: BudgetWindow | undefined;
        let allowed = 0;
        for (const { waitMs, size } of steps) {
          nowMs += waitMs;
          const result = allowInWindow(window, nowMs, size, rule);
          if (window === undefined || result.window.startMs !== window.startMs) {
            // A new window starts only once the old one is over, and never in the future.
            if (window) expect(result.window.startMs).toBeGreaterThanOrEqual(window.startMs + rule.windowMs);
            expect(result.window.startMs).toBeLessThanOrEqual(nowMs);
            allowed = 0;
          }
          if (result.isAllowed) allowed += size;
          expect(allowed).toBeLessThanOrEqual(rule.max);
          expect(result.window.used).toBe(allowed);
          // Anything that fits in a fresh window gets through once the window is over.
          if (window && nowMs - window.startMs >= rule.windowMs && size <= rule.max) expect(result.isAllowed).toBe(true);
          window = result.window;
        }
      }),
      { seed: 20261122, numRuns: 1000 },
    );
  });
});
