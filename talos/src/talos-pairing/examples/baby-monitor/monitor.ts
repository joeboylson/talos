// The run: a baby monitor shows its code on a screen the upstairs neighbour
// can see, and the neighbour types it first. The monitor asks Jun, who says
// no, so no key is ever made for the neighbour. Jun presses pair again and
// links it to her own phone.
import { pairDevice } from "../../index";
import { createExampleHub, memoryStore, QUICK_CHECKS } from "../kit/kit";
import { askParent, outcomeLine } from "./view";

export type Household = { deviceName: string; app: string; parent: string; neighbour: string };
export type MonitorRun = { outcomes: { ok: boolean; approver: string }[]; keysGiven: string[] };

export const runMonitor = async ({ deviceName, app, parent, neighbour }: Household, say: (line: string) => void): Promise<MonitorRun> => {
  let whoTypesNext = neighbour;
  const hub = createExampleHub((checkNumber, exampleHub) => {
    if (checkNumber % 2 === 0) exampleHub.enterNewestCode(whoTypesNext);
  });
  const keysGiven: string[] = [];
  const pair = () =>
    pairDevice({
      ...QUICK_CHECKS,
      hub: app,
      deviceName,
      calls: { ...hub.calls, collect: async (pairingId) => hub.calls.collect(pairingId).then((key) => (keysGiven.push(key), key)) },
      store: memoryStore(),
      // The monitor's button: Jun answers yes only for herself.
      confirmApprover: async (approver) => {
        say(askParent(approver));
        const isParent = approver === parent;
        say(`${parent}: ${isParent ? "yes" : "no"}`);
        return isParent;
      },
      onCode: ({ code }) => say(`monitor: enter ${code} in the Sleepy app`),
    });

  const first = await pair();
  say(outcomeLine(first));
  whoTypesNext = parent;
  const second = await pair();
  say(outcomeLine(second));
  return { outcomes: [first, second].map(({ ok, approver }) => ({ ok, approver })), keysGiven };
};
