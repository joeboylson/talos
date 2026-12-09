// The rules every loop keeps. A program using the module keeps its own copy
// only to show them (talos's page does), and checks that copy against these.
export const LOOP_LIMITS = {
  // Every loop needs a limit, and none can be larger than these.
  maxRuns: 999,
  maxDays: 7,
  // A run due longer ago than this was missed while nothing was checking (the
  // machine asleep or off), not just waiting for the next check.
  lateAfterMs: 60_000,
  // How often repeatChecks checks, unless told otherwise; well under lateAfterMs.
  checkEveryMs: 10_000,
} as const;
