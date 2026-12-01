// The caps talos keeps for itself. Limits both sides check live in
// talos-shared's LIMITS, and the session runner's in talos-sessions.
import { LIMITS } from "talos-shared";

export const TALOS_LIMITS = {
  // A reconnect sends each session's kept entries again, at most this many bytes
  // per millisecond: half the server's per-socket budget, so live traffic still
  // fits and the server drops nothing.
  resendBytesPerMs: LIMITS.maxSocketIngressBytes / LIMITS.socketIngressWindowMs / 2,
  // Disk checks. One check or list gets this long altogether, less than the
  // page waits for a list. A call stuck on a bad disk keeps its slot until it
  // ends, so there are few slots. A start waits for one at a time, so as many
  // can wait as there can be sessions.
  diskCheckMs: 5000,
  maxDiskChecks: 2,
  maxWaitingDiskChecks: LIMITS.maxSessions,
  // A file the page chose for a loop: what a message typed there can hold.
  maxPageFileBytes: LIMITS.maxSentTextLength,
  // An image a session shows: what fits its limit as base64 (4 characters for 3
  // bytes). Each session's newest are kept. Saving one takes less than the
  // session runner waits for it, so the session hears why it failed.
  maxShownImageBytes: Math.floor((LIMITS.maxImageBase64Length * 3) / 4),
  maxShownImagesKept: 50,
  saveImageMs: 1200,
} as const;
