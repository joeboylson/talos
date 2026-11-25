// build-worker: a build's log reaches the hub whole, through a dropped connection.
// Run from the repo root: make example EXAMPLE=build-worker
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hubLogText } from "./log";
import { DEMO_TIMINGS, runBuild } from "./worker";

const lines = readFileSync(join(import.meta.dir, "data", "build.log"), "utf8")
  .trimEnd()
  .split("\n")
  .map((text, index) => ({ n: index + 1, text }));
const runFolder = join(import.meta.dir, "run");
const said: string[] = [];
const say = (line: string) => {
  said.push(line);
  console.log(line);
};

console.log(`writing ${lines.length} lines of build log to the hub…`);
const result = await runBuild(lines, DEMO_TIMINGS, say);

mkdirSync(runFolder, { recursive: true });
writeFileSync(join(runFolder, "hub.log"), `${hubLogText(result.hubLog)}\n`);
writeFileSync(join(runFolder, "output.txt"), `${said.join("\n")}\n`);
console.log(`The hub's copy is in ${join(runFolder, "hub.log")}`);
process.exit(result.isComplete && result.hubLog.outOfOrder === 0 ? 0 : 1);
