// The pure part of greenhouse-sensor: a reading, and how a line of the run reads.
export type Reading = { at: string; tempC: number; humidity: number };

export const readingMessage = (reading: Reading) => ({ type: "reading", ...reading });

const isReading = (value: Record<string, unknown>): boolean => value.type === "reading" && typeof value.at === "string";

// The hub only ever needs the newest reading.
export const newestOnHub = (current: Reading | null, message: Record<string, unknown>): Reading | null =>
  isReading(message) ? { at: String(message.at), tempC: Number(message.tempC), humidity: Number(message.humidity) } : current;

export const describeLine = (reading: Reading, onHub: Reading | null, isHubSilent: boolean): string => {
  const sensor = `${reading.at}  ${reading.tempC.toFixed(1)}°C  ${reading.humidity}%`;
  const hub = isHubSilent ? "hub: (frozen)" : `hub: ${onHub?.at ?? "nothing yet"}`;
  return `${sensor}   ${hub}`;
};
