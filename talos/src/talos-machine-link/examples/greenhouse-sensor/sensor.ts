// greenhouse-sensor's run: a sensor reports through talos-machine-link, and
// partway through the hub freezes. The link hears nothing, gives up on the
// connection, dials again, and the hub has the newest reading once more.
import { connectToHub, type LinkLimits } from "../../index";
import { startHub, until } from "../kit/hub";
import { describeLine, newestOnHub, readingMessage, type Reading } from "./reading";

export type SensorTimings = { everyMs: number; pingEveryMs: number; freezeAtReading: number; freezeForMs: number; waitMs: number; link: Partial<LinkLimits> };
export const DEMO_TIMINGS: SensorTimings = {
  everyMs: 1000,
  pingEveryMs: 1000,
  freezeAtReading: 4,
  freezeForMs: 4500,
  waitMs: 20_000,
  link: { silentAfterMs: 3000, closeWaitMs: 500, firstRetryMs: 500, longestRetryMs: 4000 },
};

export const runSensor = async (readings: readonly Reading[], timings: SensorTimings, say: (line: string) => void) => {
  // Changed from the hub's and the link's callbacks as the run goes.
  const seen = { onHub: null as Reading | null, gaveUpOnSilence: 0 };
  let hubFrozenUntilMs = 0;
  const hub = startHub({ pingEveryMs: timings.pingEveryMs, onMessage: (message) => void (seen.onHub = newestOnHub(seen.onHub, message)) });
  const link = connectToHub({
    hubUrl: hub.url,
    getKey: async () => "greenhouse-1",
    onMessage: () => {},
    onChange: (change) => {
      if (!change.isConnected && "closeCode" in change && change.closeCode === null) seen.gaveUpOnSilence += 1;
    },
    limits: timings.link,
  });

  try {
    for (const [index, reading] of readings.entries()) {
      if (index === timings.freezeAtReading) {
        hub.goSilent(timings.freezeForMs);
        hubFrozenUntilMs = Date.now() + timings.freezeForMs;
      }
      // Only the newest matters, so it's kept as a latest message: sent now,
      // and again after any reconnect.
      link.keepLatest("reading", readingMessage(reading));
      await Bun.sleep(timings.everyMs);
      say(describeLine(reading, seen.onHub, Date.now() < hubFrozenUntilMs));
    }
    const last = readings.at(-1);
    const hasNewest = await until(() => seen.onHub?.at === last?.at, timings.waitMs);
    say(`the link gave up on a silent hub ${seen.gaveUpOnSilence} time(s); the hub has ${hasNewest ? "the newest reading" : "an old reading"}`);
    return { onHub: seen.onHub, last, hasNewest, gaveUpOnSilence: seen.gaveUpOnSilence };
  } finally {
    link.stop();
    hub.stop();
  }
};
