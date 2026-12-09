// The pure part of baby-monitor: what the monitor's little screen asks and says.
export const askParent = (approver: string): string => `monitor: "${approver}" entered the code. Is that you? [yes/no]`;

export const outcomeLine = (paired: { ok: boolean; approver: string }): string =>
  paired.ok ? `monitor: streaming to ${paired.approver}'s phone` : `monitor: not linking with ${paired.approver}; press pair for a new code`;
