// What every example shows of a worker's run: how it ended, what it turned
// down and the usage it reported. Pure.
import type { WorkerResult } from "../../index";

const endingOf = (result: WorkerResult): string => {
  if (result.outcome === "finished") return "finished";
  return `${result.outcome} (${result.cause ?? "no cause"})`;
};

export const turnedDownLines = (result: WorkerResult): string[] =>
  result.turnedDown.map(({ tool, input, reason }) => `  ${tool} ${input}\n    ${reason.split("\n")[0]}`);

export const usageLine = (result: WorkerResult): string =>
  result.usage
    ? `usage: ${Object.entries(result.usage)
        .map(([name, { percent }]) => `${name} ${percent}%`)
        .join(", ")}`
    : "usage: not reported";

export const summaryLines = (result: WorkerResult): string[] => [
  `ended: ${endingOf(result)} after ${result.seconds}s, offered ${result.toolsOffered.join(", ")}`,
  ...(result.turnedDown.length > 0 ? [`turned down ${result.turnedDown.length}:`, ...turnedDownLines(result)] : []),
  usageLine(result),
];
