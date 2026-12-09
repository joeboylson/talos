// What the examples share: a small hub standing in for a real service (it
// hands out codes in order, so runs are the same every time), places to keep
// the code being waited on, and keeping a run.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HubAnswer, HubCalls, WaitingPairing, WaitingStore } from "../../index";

type HubPairing = { pairingId: string; code: string; deviceName: string; approver: string | null; isOver: boolean };

// `onCheck` runs before each answer, with how many checks there have been, so
// an example can have someone type the newest code, or have it run out, part-way.
export type HubActions = { enterNewestCode: (who: string) => void; expireNewestCode: () => void };

export const createExampleHub = (onCheck: (checkNumber: number, hub: HubActions) => void = () => {}) => {
  let pairings: HubPairing[] = [];
  let checkCount = 0;
  const update = (pairingId: string, change: Partial<HubPairing>) =>
    void (pairings = pairings.map((pairing) => (pairing.pairingId === pairingId ? { ...pairing, ...change } : pairing)));
  const find = (pairingId: string) => pairings.find((pairing) => pairing.pairingId === pairingId && !pairing.isOver);

  const hub = {
    calls: {
      start: async (deviceName: string) => {
        const number = String(pairings.length + 1).padStart(4, "0");
        const pairing = { pairingId: `pairing-${number}`, code: `PAIR-${number}`, deviceName, approver: null, isOver: false };
        pairings = [...pairings, pairing];
        return { pairingId: pairing.pairingId, code: pairing.code, expiresAtMs: Number.MAX_SAFE_INTEGER };
      },
      check: async (pairingId: string): Promise<HubAnswer> => {
        checkCount += 1;
        onCheck(checkCount, hub);
        const pairing = find(pairingId);
        if (!pairing) return { status: "expired" };
        return pairing.approver === null ? { status: "waiting" } : { status: "approved", approver: pairing.approver };
      },
      collect: async (pairingId: string) => {
        const pairing = find(pairingId);
        if (!pairing?.approver) throw new Error("nothing to collect");
        update(pairingId, { isOver: true });
        return `${pairing.deviceName}-key`;
      },
    } satisfies HubCalls<string>,
    // Someone types the newest code.
    enterNewestCode: (who: string) => {
      const newest = pairings.at(-1);
      if (newest) update(newest.pairingId, { approver: who });
    },
    expireNewestCode: () => {
      const newest = pairings.at(-1);
      if (newest) update(newest.pairingId, { isOver: true });
    },
    codesGiven: () => pairings.map((pairing) => pairing.code),
  };
  return hub;
};

export const memoryStore = (): WaitingStore => {
  let kept: WaitingPairing | null = null;
  return {
    read: async () => kept,
    save: async (waiting) => void (kept = waiting),
    forget: async () => void (kept = null),
  };
};

export const collectLines = () => {
  const said: string[] = [];
  const say = (line: string) => void (said.push(line), console.log(line));
  return { said, say };
};

export const keepRun = (folder: string, said: readonly string[]): void => {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "output.txt"), `${said.join("\n")}\n`);
};

export const QUICK_CHECKS = { checkEveryMs: 20 };
