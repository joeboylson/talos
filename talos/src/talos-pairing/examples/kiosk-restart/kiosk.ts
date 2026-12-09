// The run: a museum kiosk shows a code, loses power, boots again and shows
// the same code (it kept it in a file), lets that one run out, and gets
// linked on the next.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { pairDevice, type WaitingStore } from "../../index";
import { createExampleHub, QUICK_CHECKS } from "../kit/kit";
import { kioskEvent, kioskScreen } from "./view";

export type Kiosk = { deviceName: string; museum: string; staff: string };

const POWER_CUT_ON_CHECK = 2;
const RUNS_OUT_ON_CHECK = 3;
const ENTERED_ON_CHECK = 5;

const fileStore = (file: string): WaitingStore => ({
  read: () => Bun.file(file).json().catch(() => null),
  save: async (waiting) => void (await Bun.write(file, JSON.stringify(waiting, null, 2))),
  forget: () => rm(file, { force: true }),
});

export type KioskRun = { codesShown: string[]; codesGiven: string[]; key: string | null; isFileLeft: boolean };

export const runKiosk = async ({ deviceName, museum, staff }: Kiosk, folder: string, say: (line: string) => void): Promise<KioskRun> => {
  const hub = createExampleHub((checkNumber, exampleHub) => {
    if (checkNumber === POWER_CUT_ON_CHECK) throw new Error("power cut");
    if (checkNumber === RUNS_OUT_ON_CHECK) exampleHub.expireNewestCode();
    if (checkNumber === ENTERED_ON_CHECK) exampleHub.enterNewestCode(staff);
  });
  const waitingFile = join(folder, "waiting-code.json");
  const codesShown: string[] = [];
  const boot = (bootNumber: number) =>
    pairDevice({
      ...QUICK_CHECKS,
      hub: museum,
      deviceName,
      calls: hub.calls,
      store: fileStore(waitingFile),
      confirmApprover: async (approver) => approver === staff,
      onCode: ({ code }) => void (codesShown.push(code), say(kioskScreen(bootNumber, code))),
      onExpired: () => say(kioskEvent("expired")),
    });

  await rm(waitingFile, { force: true });
  await boot(1).catch(() => say(kioskEvent("power-cut")));
  const paired = await boot(2);
  if (paired.ok) say(kioskEvent("ready", paired.approver));
  return { codesShown, codesGiven: hub.codesGiven(), key: paired.ok ? paired.key : null, isFileLeft: await Bun.file(waitingFile).exists() };
};
