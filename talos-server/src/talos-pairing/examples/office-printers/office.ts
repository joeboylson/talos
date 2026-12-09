// The run: a morning's new printers all ask to join the print server at once.
// Nobody approves the first round, so their codes run out and the ones turned
// away get in on the second try, and the admin approves them all.
import { createMemoryPairingStore, createPairings } from "../../index";
import { createClock, MINUTE_MS } from "../kit/kit";
import { describeStart, type Printer, type StartOutcome } from "./view";

const OFFICE_LIMITS = { lifetimeMs: 10 * MINUTE_MS, maxWaiting: 4, maxWaitingPerSource: 2 };

type OfficeRun = { firstRound: StartOutcome[]; secondRound: StartOutcome[]; joined: string[] };

export const runOffice = async (printers: Printer[], say: (line: string) => void): Promise<OfficeRun> => {
  const clock = createClock();
  const printServer = createPairings<string>({ ...OFFICE_LIMITS, store: createMemoryPairingStore(), now: clock.now });
  // One at a time, in order, so each start sees the ones before it.
  const tryAll = async (round: Printer[]) => {
    const tried: { printer: Printer; started: Awaited<ReturnType<typeof printServer.start>> }[] = [];
    for (const printer of round) {
      const started = await printServer.start(printer.name, printer.network);
      say(describeStart(printer, started));
      tried.push({ printer, started });
    }
    return tried;
  };

  say("-- 9:00, the printers are plugged in");
  const first = await tryAll(printers);
  clock.wait(OFFICE_LIMITS.lifetimeMs);
  say("-- 9:10, nobody entered a code; they've all run out");
  const turnedAway = first.filter(({ started }) => !started.ok).map(({ printer }) => printer);
  const second = await tryAll(turnedAway);

  say("-- the admin enters the new codes");
  const joined: string[] = [];
  for (const { started } of second) {
    if (!started.ok || !(await printServer.approve(started.code, "admin")).ok) continue;
    const collected = await printServer.collect(started.pairingId);
    if (collected.ok) joined.push(collected.deviceName);
  }
  joined.forEach((name) => say(`joined: ${name}`));
  const outcome = (started: StartOutcome) => (started.ok ? { ok: true as const, code: started.code } : started);
  return { firstRound: first.map(({ started }) => outcome(started)), secondRound: second.map(({ started }) => outcome(started)), joined };
};
