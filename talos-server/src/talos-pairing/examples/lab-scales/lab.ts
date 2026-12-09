// The run: a lab links its new scales to its records system. Two technicians
// type the same code at once, a scale asks for its key too early, one code is
// typed after it ran out, and a scale asks for its key twice.
import { createMemoryPairingStore, createPairings, type Started } from "../../index";
import { createClock, MINUTE_MS } from "../kit/kit";
import { describeEvent, type LabEvent } from "./view";

const LAB_LIMITS = { lifetimeMs: 5 * MINUTE_MS, maxWaiting: 20, maxWaitingPerSource: 5 };
const LAB_NETWORK = "lab-network";

export type Lab = { technicians: [string, string]; scales: [string, string, string] };

export const runLab = async ({ technicians: [first, second], scales: [scaleA, scaleB, scaleC] }: Lab, say: (line: string) => void): Promise<LabEvent[]> => {
  const clock = createClock();
  const records = createPairings<string>({ ...LAB_LIMITS, store: createMemoryPairingStore(), now: clock.now });
  const events: LabEvent[] = [];
  const note = (event: LabEvent) => void (events.push(event), say(describeEvent(event)));

  const start = async (scale: string): Promise<Started> => {
    const started = await records.start(scale, LAB_NETWORK);
    if (!started.ok) throw new Error(`the lab's limits are too low: ${started.reason}`);
    note({ kind: "code", scale });
    return started;
  };
  const enter = async (who: string, scale: string, code: string) =>
    note({ kind: "entered", who, scale, result: (await records.approve(code, who)).ok ? "linked" : "no-such-code" });
  const collect = async (scale: string, pairingId: string) =>
    note({ kind: "collect", scale, result: (await records.collect(pairingId)).ok ? "key" : "not-approved" });
  const wait = (minutes: number) => {
    clock.wait(minutes * MINUTE_MS);
    note({ kind: "wait", minutes });
  };

  const a = await start(scaleA);
  await collect(scaleA, a.pairingId);
  await enter(first, scaleA, a.code);
  await enter(second, scaleA, a.code);
  await collect(scaleA, a.pairingId);
  await collect(scaleA, a.pairingId);

  const b = await start(scaleB);
  const c = await start(scaleC);
  wait(3);
  await enter(second, scaleB, b.code);
  await collect(scaleB, b.pairingId);
  wait(3);
  await enter(first, scaleC, c.code);
  await collect(scaleC, c.pairingId);
  return events;
};
