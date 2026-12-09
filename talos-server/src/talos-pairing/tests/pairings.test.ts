import { describe, expect, test } from "bun:test";
import { createMemoryPairingStore, createPairings, type PairingStore, type Started } from "../index";

const LIMITS = { lifetimeMs: 1000, maxWaiting: 3, maxWaitingPerSource: 2 };

const setUp = ({ store = createMemoryPairingStore<string>() }: { store?: PairingStore<string> } = {}) => {
  let nowMs = 0;
  const pairings = createPairings<string>({ ...LIMITS, store, now: () => nowMs });
  const startOk = async (source = "a"): Promise<Started> => {
    const started = await pairings.start("lamp", source);
    if (!started.ok) throw new Error(started.reason);
    return started;
  };
  return { pairings, startOk, wait: (ms: number) => void (nowMs += ms) };
};

describe("pairing a device", () => {
  test("start, approve, check and collect hand out one key to the approver", async () => {
    const { pairings, startOk } = setUp();
    const { pairingId, code, expiresAtMs } = await startOk();
    expect(expiresAtMs).toBe(LIMITS.lifetimeMs);
    expect(await pairings.check(pairingId)).toEqual({ status: "waiting" });
    expect(await pairings.approve(code.toLowerCase().replace("-", ""), "ana")).toEqual({ ok: true, deviceName: "lamp" });
    expect(await pairings.check(pairingId)).toEqual({ status: "approved", approver: "ana" });
    const collected = await pairings.collect(pairingId);
    expect(collected.ok && collected.approver).toBe("ana");
    expect(collected.ok && collected.key.secret).toBeString();
    expect(await pairings.collect(pairingId)).toEqual({ ok: false, reason: "not-approved" });
    expect(await pairings.check(pairingId)).toEqual({ status: "expired" });
  });

  test("a code is approved once, even by two people at the same moment", async () => {
    const { pairings, startOk } = setUp();
    const { code } = await startOk();
    const results = await Promise.all([pairings.approve(code, "eve"), pairings.approve(code, "ana")]);
    expect(results.map(({ ok }) => ok).sort()).toEqual([false, true]);
  });

  test("a key is collected once, even when asked for twice at the same moment", async () => {
    const { pairings, startOk } = setUp();
    const { pairingId, code } = await startOk();
    await pairings.approve(code, "ana");
    const results = await Promise.all([pairings.collect(pairingId), pairings.collect(pairingId)]);
    expect(results.map(({ ok }) => ok).sort()).toEqual([false, true]);
  });

  test("nothing is collected before approval, and the pairing keeps waiting", async () => {
    const { pairings, startOk } = setUp();
    const { pairingId } = await startOk();
    expect(await pairings.collect(pairingId)).toEqual({ ok: false, reason: "not-approved" });
    expect(await pairings.check(pairingId)).toEqual({ status: "waiting" });
  });

  test("a code runs out at the very moment it expires, and so does its key", async () => {
    const { pairings, startOk, wait } = setUp();
    const { pairingId, code } = await startOk();
    const late = await startOk("b");
    await pairings.approve(late.code, "ana");
    wait(LIMITS.lifetimeMs);
    expect(await pairings.check(pairingId)).toEqual({ status: "expired" });
    expect(await pairings.approve(code, "ana")).toEqual({ ok: false, reason: "no-such-code" });
    expect(await pairings.collect(late.pairingId)).toEqual({ ok: false, reason: "not-approved" });
  });

  test("waiting pairings are capped per source and in all, and free up as they expire", async () => {
    const { pairings, startOk, wait } = setUp();
    await startOk("a");
    await startOk("a");
    expect(await pairings.start("lamp", "a")).toEqual({ ok: false, reason: "too-many-from-source" });
    await startOk("b");
    expect(await pairings.start("lamp", "c")).toEqual({ ok: false, reason: "too-many-waiting" });
    wait(LIMITS.lifetimeMs);
    expect((await pairings.start("lamp", "a")).ok).toBe(true);
  });

  test("an id that was never handed out isn't looked up in the store", async () => {
    const asked: string[] = [];
    const memory = createMemoryPairingStore<string>();
    const store = { ...memory, find: (id: string) => (asked.push(id), memory.find(id)), take: (id: string, nowMs: number) => (asked.push(id), memory.take(id, nowMs)) };
    const { pairings } = setUp({ store });
    expect(await pairings.check("x".repeat(3000))).toEqual({ status: "expired" });
    expect(await pairings.collect("x".repeat(3000))).toEqual({ ok: false, reason: "not-approved" });
    expect(asked).toEqual([]);
  });

  test("hubs sharing one store: one starts, another approves, a third hands out the key", async () => {
    const store = createMemoryPairingStore<string>();
    const [first, second, third] = [setUp({ store }), setUp({ store }), setUp({ store })];
    const { pairingId, code } = await first.startOk();
    expect(await second.pairings.approve(code, "ana")).toEqual({ ok: true, deviceName: "lamp" });
    expect(await first.pairings.check(pairingId)).toEqual({ status: "approved", approver: "ana" });
    expect((await third.pairings.collect(pairingId)).ok).toBe(true);
    expect((await first.pairings.collect(pairingId)).ok).toBe(false);
  });
});
