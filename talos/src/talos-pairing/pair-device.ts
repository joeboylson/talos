export type StartedPairing = { pairingId: string; code: string; expiresAtMs: number };
export type HubAnswer = { status: "waiting" } | { status: "approved"; approver: string } | { status: "expired" };

// How the device talks to its hub; the program brings the transport.
export type HubCalls<Key> = {
  start: (deviceName: string) => Promise<StartedPairing>;
  check: (pairingId: string) => Promise<HubAnswer>;
  collect: (pairingId: string) => Promise<Key>;
};

export type WaitingPairing = StartedPairing & { hub: string; deviceName: string };

// Where the code being waited on is kept, so a device started again shows
// the same one instead of using up the hub's few codes per source.
export type WaitingStore = {
  read: () => Promise<unknown>;
  save: (waiting: WaitingPairing) => Promise<void>;
  forget: () => Promise<void>;
};

export type DevicePairingOptions<Key> = {
  // Which hub this is, so a code kept for another hub is never shown.
  hub: string;
  deviceName: string;
  calls: HubCalls<Key>;
  store: WaitingStore;
  // Whoever entered the code may not be the device's owner (someone else saw
  // it), so the owner says yes at the device before any key is collected.
  confirmApprover: (approver: string) => Promise<boolean>;
  checkEveryMs: number;
  onCode?: (waiting: WaitingPairing) => void;
  onStillWaiting?: () => void;
  onExpired?: () => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type DevicePaired<Key> = { ok: true; approver: string; key: Key };
export type DeviceRefused = { ok: false; reason: "not-confirmed"; approver: string };

// A kept code is used only for the same hub and device name, until it runs out.
export const pickWaitingPairing = (saved: unknown, hub: string, deviceName: string, nowMs: number): WaitingPairing | null => {
  if (typeof saved !== "object" || saved === null) return null;
  const { pairingId, code, expiresAtMs } = saved as Partial<WaitingPairing>;
  const isWaiting =
    Reflect.get(saved, "hub") === hub &&
    Reflect.get(saved, "deviceName") === deviceName &&
    typeof pairingId === "string" &&
    typeof code === "string" &&
    typeof expiresAtMs === "number" &&
    expiresAtMs > nowMs;
  return isWaiting ? { hub, deviceName, pairingId, code, expiresAtMs } : null;
};

// Shows a code (the one already waiting, if any), waits for someone to enter
// it, asks the owner whether that was them, and only then collects the key.
// Starts over with a fresh code if this one runs out.
export const pairDevice = async <Key>(options: DevicePairingOptions<Key>): Promise<DevicePaired<Key> | DeviceRefused> => {
  const { hub, deviceName, calls, store, confirmApprover, checkEveryMs, now = Date.now, sleep = Bun.sleep } = options;

  const startPairing = async (): Promise<WaitingPairing> => {
    const waiting = { hub, deviceName, ...(await calls.start(deviceName)) };
    await store.save(waiting);
    return waiting;
  };
  const waiting = pickWaitingPairing(await store.read(), hub, deviceName, now()) ?? (await startPairing());
  options.onCode?.(waiting);

  const waitForApprover = async (): Promise<string | null> => {
    await sleep(checkEveryMs);
    const answer = await calls.check(waiting.pairingId);
    if (answer.status === "approved") return answer.approver;
    if (answer.status === "expired") return null;
    options.onStillWaiting?.();
    return waitForApprover();
  };

  const approver = await waitForApprover();
  if (approver === null) {
    await store.forget();
    options.onExpired?.();
    return pairDevice(options);
  }
  // Entered by someone, so it's spent once refused or collected; a failed
  // collect keeps it, so a retry can collect it without a new code.
  if (!(await confirmApprover(approver))) {
    await store.forget();
    return { ok: false, reason: "not-confirmed", approver };
  }
  const key = await calls.collect(waiting.pairingId);
  await store.forget();
  return { ok: true, approver, key };
};
