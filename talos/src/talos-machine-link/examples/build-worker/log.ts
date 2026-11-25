// The pure part of build-worker: the hub's copy of the log, built from what
// arrives, and whether a line ever came before one older than it.
export type LogLine = { n: number; text: string };

// highest: the newest line number seen. outOfOrder: lines that came while an
// older one was still missing, which a reader of the log would see as a jump.
export type HubLog = { lines: ReadonlyMap<number, string>; highest: number; outOfOrder: number };
export const EMPTY_HUB_LOG: HubLog = { lines: new Map(), highest: 0, outOfOrder: 0 };

const isMissingBefore = (log: HubLog, n: number): boolean => Array.from({ length: n - 1 }, (_, index) => index + 1).some((earlier) => !log.lines.has(earlier));

export const applyToHubLog = (log: HubLog, message: Record<string, unknown>): HubLog => {
  if (message.type !== "log" || !Array.isArray(message.lines)) return log;
  return (message.lines as LogLine[]).reduce<HubLog>((current, { n, text }) => {
    const cameEarly = !current.lines.has(n) && isMissingBefore(current, n);
    return { lines: new Map(current.lines).set(n, text), highest: Math.max(current.highest, n), outOfOrder: current.outOfOrder + (cameEarly ? 1 : 0) };
  }, log);
};

export const isWhole = (log: HubLog, lines: readonly LogLine[]): boolean => lines.every(({ n, text }) => log.lines.get(n) === text);

export const hubLogText = (log: HubLog): string =>
  [...log.lines.entries()]
    .sort(([first], [second]) => first - second)
    .map(([, text]) => text)
    .join("\n");
