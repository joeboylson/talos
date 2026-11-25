// The link's defaults. A program passes its own (talos passes the server's),
// so nothing here has to match anyone else's copy.
export type LinkLimits = {
  // Heard nothing from the hub for this long: the connection is taken as gone.
  // Longer than the hub's keep-alive interval, so a quiet but live hub never
  // trips it.
  silentAfterMs: number;
  // A close that doesn't finish (a dead network) is taken as done after this.
  closeWaitMs: number;
  // Retry waits double from the first to the longest. A connection that stayed
  // up stableAfterMs starts them over.
  firstRetryMs: number;
  longestRetryMs: number;
  stableAfterMs: number;
  // A resend goes in batches no bigger than these, paced so the hub's byte
  // budget isn't overrun.
  maxBatchBytes: number;
  maxBatchItems: number;
  resendBytesPerMs: number;
};

export const LINK_DEFAULTS: LinkLimits = {
  silentAfterMs: 75_000,
  closeWaitMs: 5000,
  firstRetryMs: 2000,
  longestRetryMs: 30_000,
  stableAfterMs: 30_000,
  maxBatchBytes: 256 * 1024,
  maxBatchItems: Number.POSITIVE_INFINITY,
  resendBytesPerMs: 1024,
};
