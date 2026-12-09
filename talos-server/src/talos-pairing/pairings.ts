import { randomUUID } from "node:crypto";
import { createCode, normalizeCode } from "./code";
import { createDeviceKey, type DeviceKey } from "./device-key";
import { isUuid } from "./uuid";

export type PairingLimits = {
  // How long a code waits to be entered, and then collected.
  lifetimeMs: number;
  // Starting needs no sign-in, so cap how many wait at once, in all and from
  // one source (like an address), so a few sources can't lock everyone out.
  maxWaiting: number;
  maxWaitingPerSource: number;
};

// A pairing as the store keeps it. approver is null until someone enters the code.
export type Pairing<Approver> = {
  pairingId: string;
  code: string;
  deviceName: string;
  source: string;
  expiresAtMs: number;
  approver: Approver | null;
};

// Where waiting pairings are kept. Hubs that share one store (like two
// servers during a deploy) see each other's pairings: one can start a pairing
// and another approve it. approve and take must each check and change in one
// step inside the store, so two hubs can never both approve one code or both
// collect one key. A pairing past its expiresAtMs may still be listed or
// found; the hub skips it.
export type PairingStore<Approver> = {
  list: () => Promise<Pairing<Approver>[]>;
  find: (pairingId: string) => Promise<Pairing<Approver> | null>;
  // May forget pairings that expired by nowMs.
  add: (pairing: Pairing<Approver>, nowMs: number) => Promise<void>;
  // Sets the approver only if the pairing is there, has none yet, and expires
  // after nowMs. False otherwise.
  approve: (pairingId: string, approver: Approver, nowMs: number) => Promise<boolean>;
  // Removes the pairing and gives it back, only if it's there, approved, and
  // expires after nowMs. Null otherwise.
  take: (pairingId: string, nowMs: number) => Promise<Pairing<Approver> | null>;
};

export type PairingOptions<Approver> = PairingLimits & { store: PairingStore<Approver>; now?: () => number };

export type Refusal<Reason extends string> = { ok: false; reason: Reason };
export type Started = { ok: true; pairingId: string; code: string; expiresAtMs: number };
export type Checked<Approver> = { status: "waiting" } | { status: "approved"; approver: Approver } | { status: "expired" };
export type Approved = { ok: true; deviceName: string };
export type Collected<Approver> = { ok: true; deviceName: string; approver: Approver; key: DeviceKey };

// A store that keeps pairings in this process's memory: for one hub alone, or
// tests. Each call changes the list in one synchronous step.
export const createMemoryPairingStore = <Approver>(): PairingStore<Approver> => {
  let pairings: Pairing<Approver>[] = [];
  const findLive = (pairingId: string, nowMs: number) =>
    pairings.find((pairing) => pairing.pairingId === pairingId && pairing.expiresAtMs > nowMs);
  return {
    list: async () => pairings,
    find: async (pairingId) => pairings.find((pairing) => pairing.pairingId === pairingId) ?? null,
    add: async (pairing, nowMs) => {
      pairings = [...pairings.filter(({ expiresAtMs }) => expiresAtMs > nowMs), pairing];
    },
    approve: async (pairingId, approver, nowMs) => {
      const pairing = findLive(pairingId, nowMs);
      if (!pairing || pairing.approver !== null) return false;
      pairings = pairings.map((candidate) => (candidate === pairing ? { ...candidate, approver } : candidate));
      return true;
    },
    take: async (pairingId, nowMs) => {
      const pairing = findLive(pairingId, nowMs);
      if (!pairing || pairing.approver === null) return null;
      pairings = pairings.filter((candidate) => candidate !== pairing);
      return pairing;
    },
  };
};

export const createPairings = <Approver>({ lifetimeMs, maxWaiting, maxWaitingPerSource, store, now = Date.now }: PairingOptions<Approver>) => {
  const stillWaiting = async (nowMs: number): Promise<Pairing<Approver>[]> =>
    (await store.list()).filter((pairing) => pairing.expiresAtMs > nowMs);

  // shortcut: the counts are read, then the pairing added, so two starts at
  // the same moment can each pass a cap with one place left; fine while the
  // caps only stop floods, make the count part of the store's step if one
  // must hold exactly.
  const start = async (deviceName: string, source: string): Promise<Started | Refusal<"too-many-from-source" | "too-many-waiting">> => {
    const nowMs = now();
    const current = await stillWaiting(nowMs);
    const waitingFromSource = current.filter((pairing) => pairing.source === source).length;
    if (waitingFromSource >= maxWaitingPerSource) return { ok: false, reason: "too-many-from-source" };
    if (current.length >= maxWaiting) return { ok: false, reason: "too-many-waiting" };
    const pairing: Pairing<Approver> = { pairingId: randomUUID(), code: createCode(), deviceName, source, expiresAtMs: nowMs + lifetimeMs, approver: null };
    await store.add(pairing, nowMs);
    return { ok: true, pairingId: pairing.pairingId, code: pairing.code, expiresAtMs: pairing.expiresAtMs };
  };

  const check = async (pairingId: string): Promise<Checked<Approver>> => {
    const pairing = isUuid(pairingId) ? await store.find(pairingId) : null;
    if (!pairing || pairing.expiresAtMs <= now()) return { status: "expired" };
    if (pairing.approver === null) return { status: "waiting" };
    return { status: "approved", approver: pairing.approver };
  };

  // Approving only says who wants the device; no key exists until the device
  // collects it, so the device can first ask whether that's the right person.
  const approve = async (typedCode: string, approver: Approver): Promise<Approved | Refusal<"no-such-code">> => {
    const code = normalizeCode(typedCode);
    const nowMs = now();
    const pairing = (await stillWaiting(nowMs)).find((candidate) => candidate.code === code && candidate.approver === null);
    if (!pairing || !(await store.approve(pairing.pairingId, approver, nowMs))) return { ok: false, reason: "no-such-code" };
    return { ok: true, deviceName: pairing.deviceName };
  };

  // Hands out the key once: the pairing goes as it's collected.
  const collect = async (pairingId: string): Promise<Collected<Approver> | Refusal<"not-approved">> => {
    const pairing = isUuid(pairingId) ? await store.take(pairingId, now()) : null;
    if (!pairing || pairing.approver === null) return { ok: false, reason: "not-approved" };
    return { ok: true, deviceName: pairing.deviceName, approver: pairing.approver, key: createDeviceKey() };
  };

  return { start, check, approve, collect };
};

export type Pairings<Approver> = ReturnType<typeof createPairings<Approver>>;
