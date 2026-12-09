// For times only compared with each other (silence, a check vs a sign-out):
// it only moves forward, so a clock jumping back can't stretch a wait or let a
// socket in after a sign-out.
export const steadyNow = (): number => performance.timeOrigin + performance.now();

// Whether this much more fits in a socket's per-window budget, and the new
// window. A dropped message isn't counted, so small ones still trickle through
// once a flood has filled the budget with big ones.
export type BudgetWindow = { startMs: number; used: number };
export const allowInWindow = (
  previous: BudgetWindow | undefined,
  nowMs: number,
  size: number,
  { windowMs, max }: { windowMs: number; max: number },
): { isAllowed: boolean; window: BudgetWindow } => {
  // A window that starts after now (the clock jumped back) is over too.
  const elapsedMs = previous === undefined ? -1 : nowMs - previous.startMs;
  const window = previous && elapsedMs >= 0 && elapsedMs < windowMs ? previous : null;
  const startMs = window ? window.startMs : nowMs;
  const used = window ? window.used : 0;
  const isAllowed = used + size <= max;
  return { isAllowed, window: { startMs, used: isAllowed ? used + size : used } };
};
