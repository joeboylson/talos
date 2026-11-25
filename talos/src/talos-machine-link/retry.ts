// Retry waits double after each failure, up to the longest.
export const retryWaitFor = (failedAttempts: number, firstRetryMs: number, longestRetryMs: number): number =>
  Math.min(firstRetryMs * 2 ** Math.max(0, failedAttempts - 1), longestRetryMs);
