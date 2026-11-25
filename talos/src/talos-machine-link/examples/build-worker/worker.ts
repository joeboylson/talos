// build-worker's run: a worker writes its build log to a hub through
// talos-machine-link, line by line. Partway through, the hub drops the
// connection. The log still arrives whole, and no line comes before an older
// one: new lines wait while the link sends the old ones again.
import { connectToHub, type LinkLimits } from "../../index";
import { startHub, until } from "../kit/hub";
import { applyToHubLog, EMPTY_HUB_LOG, isWhole, type LogLine } from "./log";

export type WorkerTimings = { everyMs: number; pingEveryMs: number; dropAtLine: number; waitMs: number; link: Partial<LinkLimits> };
export const DEMO_TIMINGS: WorkerTimings = {
  everyMs: 300,
  pingEveryMs: 1000,
  dropAtLine: 12,
  waitMs: 20_000,
  // Slow enough that new lines are written while the old ones go again.
  link: { firstRetryMs: 300, longestRetryMs: 2000, maxBatchItems: 4, resendBytesPerMs: 0.2 },
};

export const runBuild = async (lines: readonly LogLine[], timings: WorkerTimings, say: (line: string) => void) => {
  const seen = { hubLog: EMPTY_HUB_LOG };
  const hub = startHub({ pingEveryMs: timings.pingEveryMs, onMessage: (message) => void (seen.hubLog = applyToHubLog(seen.hubLog, message)) });
  const link = connectToHub({ hubUrl: hub.url, getKey: async () => "worker-7", onMessage: () => {}, limits: timings.link });
  const toMessage = (batch: LogLine[]) => ({ type: "log", lines: batch });

  try {
    await until(() => link.isConnected(), timings.waitMs);
    const written: LogLine[] = [];
    for (const line of lines) {
      written.push(line);
      link.keepFeed("log", [...written], toMessage);
      link.sendLive("log", [line]);
      if (line.n === timings.dropAtLine) {
        hub.dropEveryone();
        say(`line ${line.n}: the hub dropped the connection`);
      }
      await Bun.sleep(timings.everyMs);
    }
    const isComplete = await until(() => isWhole(seen.hubLog, lines), timings.waitMs);
    const { hubLog } = seen;
    say(`the hub has ${hubLog.lines.size} of ${lines.length} lines; ${hubLog.outOfOrder} came before an older one`);
    return { hubLog, isComplete };
  } finally {
    link.stop();
    hub.stop();
  }
};
