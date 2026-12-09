// The pure part: the night as lines to read.
import { clockText, untilText } from "../kit/kit";
import type { RunnerEvent } from "./runners";

const eventLine = (event: RunnerEvent): string => {
  const head = `${clockText(event.atMs)}  ${event.runner.padEnd(8)}`;
  if (event.type === "alert") {
    const { account, limit, percent, resetsAtMs } = event.hit;
    const resets = resetsAtMs === null ? "" : `, resets in ${untilText(resetsAtMs, event.atMs)}`;
    return `${head} ! ${account} at ${Math.floor(percent)}% of its ${limit} limit${resets}`;
  }
  if (event.type === "stayed") return `${head} stays on ${event.account} (${event.reason})`;
  return `${head} started on ${event.account} (${event.reason})${event.isOnIt ? "" : " but it's on another login"}`;
};

export const dayLines = (events: readonly RunnerEvent[]): string[] => events.map(eventLine);
