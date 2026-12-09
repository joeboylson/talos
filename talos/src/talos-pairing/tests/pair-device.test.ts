import { expect, test } from "bun:test";
import { pickWaitingPairing } from "../pair-device";
import { pairDevice, type HubAnswer, type WaitingPairing } from "../index";

const HUB = "https://hub.example.com";
const waiting: WaitingPairing = { hub: HUB, deviceName: "lamp", pairingId: "p1", code: "ABCD-EFGH", expiresAtMs: 2000 };

test("a kept code is used again only for the same hub and name, while it lasts", () => {
  expect(pickWaitingPairing(waiting, HUB, "lamp", 1000)).toEqual(waiting);
  expect(pickWaitingPairing(waiting, HUB, "lamp", 2000)).toBeNull();
  expect(pickWaitingPairing(waiting, "https://other.example.com", "lamp", 1000)).toBeNull();
  expect(pickWaitingPairing(waiting, HUB, "kettle", 1000)).toBeNull();
  expect(pickWaitingPairing({ ...waiting, code: 5 }, HUB, "lamp", 1000)).toBeNull();
  expect(pickWaitingPairing(null, HUB, "lamp", 1000)).toBeNull();
});

// A hub that answers from a script, one answer per check, and remembers what it was asked.
const scriptedHub = (answers: HubAnswer[]) => {
  const asked: string[] = [];
  let starts = 0;
  return {
    asked,
    calls: {
      start: async () => {
        starts += 1;
        asked.push(`start`);
        return { pairingId: `p${starts}`, code: `CODE-000${starts}`, expiresAtMs: 10_000 };
      },
      check: async (pairingId: string) => {
        asked.push(`check ${pairingId}`);
        return answers.shift() ?? { status: "waiting" as const };
      },
      collect: async (pairingId: string) => {
        asked.push(`collect ${pairingId}`);
        return `key-for-${pairingId}`;
      },
    },
  };
};

const memoryStore = (kept: unknown = null) => {
  const store = { kept, read: async () => store.kept, save: async (next: WaitingPairing) => void (store.kept = next), forget: async () => void (store.kept = null) };
  return store;
};

const baseOptions = { hub: HUB, deviceName: "lamp", checkEveryMs: 0, now: () => 0, sleep: async () => {} };

test("waits until someone enters the code, then collects once the owner says yes", async () => {
  const hub = scriptedHub([{ status: "waiting" }, { status: "approved", approver: "ana" }]);
  const store = memoryStore();
  const codes: string[] = [];
  const paired = await pairDevice({ ...baseOptions, calls: hub.calls, store, confirmApprover: async () => true, onCode: ({ code }) => codes.push(code) });
  expect(paired).toEqual({ ok: true, approver: "ana", key: "key-for-p1" });
  expect(codes).toEqual(["CODE-0001"]);
  expect(hub.asked).toEqual(["start", "check p1", "check p1", "collect p1"]);
  expect(store.kept).toBeNull();
});

test("a kept code is shown again instead of starting a new one", async () => {
  const hub = scriptedHub([{ status: "approved", approver: "ana" }]);
  const paired = await pairDevice({ ...baseOptions, calls: hub.calls, store: memoryStore(waiting), confirmApprover: async () => true });
  expect(paired.ok).toBe(true);
  expect(hub.asked).toEqual(["check p1", "collect p1"]);
});

test("a code that runs out is forgotten and a new one shown", async () => {
  const hub = scriptedHub([{ status: "expired" }, { status: "approved", approver: "ana" }]);
  const codes: string[] = [];
  let expiredCount = 0;
  const paired = await pairDevice({
    ...baseOptions,
    calls: hub.calls,
    store: memoryStore(),
    confirmApprover: async () => true,
    onCode: ({ code }) => codes.push(code),
    onExpired: () => void (expiredCount += 1),
  });
  expect(paired).toEqual({ ok: true, approver: "ana", key: "key-for-p2" });
  expect(codes).toEqual(["CODE-0001", "CODE-0002"]);
  expect(expiredCount).toBe(1);
});

test("someone the owner doesn't know entered the code: nothing is collected and the code is gone", async () => {
  const hub = scriptedHub([{ status: "approved", approver: "eve" }]);
  const store = memoryStore();
  const paired = await pairDevice({ ...baseOptions, calls: hub.calls, store, confirmApprover: async (approver) => approver === "ana" });
  expect(paired).toEqual({ ok: false, reason: "not-confirmed", approver: "eve" });
  expect(hub.asked.some((line) => line.startsWith("collect"))).toBe(false);
  expect(store.kept).toBeNull();
});
