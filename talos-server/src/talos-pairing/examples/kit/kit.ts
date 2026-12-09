// What the examples share: a clock moved by hand (so runs are the same every
// time), and keeping a run to open.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const createClock = (startMs = 0) => {
  let nowMs = startMs;
  return { now: () => nowMs, wait: (ms: number) => void (nowMs += ms) };
};

export const MINUTE_MS = 60_000;

// What was said, and one JSON file of what the run ended with.
export const keepRun = (folder: string, said: readonly string[], endedWith: Record<string, unknown>): void => {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "output.txt"), `${said.join("\n")}\n`);
  Object.entries(endedWith).forEach(([name, value]) => writeFileSync(join(folder, `${name}.json`), `${JSON.stringify(value, null, 2)}\n`));
};

export const collectLines = () => {
  const said: string[] = [];
  const say = (line: string) => void (said.push(line), console.log(line));
  return { said, say };
};
