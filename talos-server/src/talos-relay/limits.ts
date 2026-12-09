// The relay's defaults. A program passes its own (talos passes the server's),
// so nothing here has to match anyone else's copy.
export type RelayLimits = {
  // Heard nothing from a socket for this long: it's closed as gone. Longer
  // than the keep-alive tick, so a quiet but live socket never trips it.
  silentAfterMs: number;
  // Each socket's budget per window, checked before its message is handed on,
  // so a flood of big or tiny frames can't hold up everyone else's.
  budgetWindowMs: number;
  maxMessagesPerWindow: number;
  maxBytesPerWindow: number;
  // What may wait for one backed-up viewer before it's closed.
  maxWaitingViewerBytes: number;
  // Request ids one viewer has remembered; past this its oldest are forgotten.
  maxRequestsPerViewer: number;
  // Report changes are sent to an owner's viewers at most once per this
  // window, as one device list.
  deviceListCoalesceMs: number;
  // How long a sign-out or removal still turns away a socket whose check began
  // before it.
  recentForMs: number;
};

export const RELAY_DEFAULTS: RelayLimits = {
  silentAfterMs: 75_000,
  budgetWindowMs: 1000,
  maxMessagesPerWindow: 1000,
  maxBytesPerWindow: 32 * 1024 * 1024,
  maxWaitingViewerBytes: 64 * 1024 * 1024,
  maxRequestsPerViewer: 200,
  deviceListCoalesceMs: 100,
  recentForMs: 60_000,
};

export type CloseReason = { code: number; reason: string };
export type RelayCloses = {
  replaced: CloseReason;
  removed: CloseReason;
  signedOut: CloseReason;
  expired: CloseReason;
  silent: CloseReason;
  tooFarBehind: CloseReason;
};

// WebSocket close codes 4000–4999 are free for programs to define.
export const RELAY_CLOSES: RelayCloses = {
  replaced: { code: 4000, reason: "replaced by a newer connection" },
  removed: { code: 4001, reason: "device removed" },
  signedOut: { code: 4002, reason: "signed out" },
  expired: { code: 4003, reason: "sign-in expired" },
  silent: { code: 4004, reason: "heard nothing for too long" },
  tooFarBehind: { code: 4005, reason: "too far behind" },
};
