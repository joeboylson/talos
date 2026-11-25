// greenhouse-sensor: a sensor keeps reporting through a hub that freezes.
// Run from the repo root: make example EXAMPLE=greenhouse-sensor
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Reading } from "./reading";
import { DEMO_TIMINGS, runSensor } from "./sensor";

const readings = JSON.parse(readFileSync(join(import.meta.dir, "data", "readings.json"), "utf8")) as Reading[];
const runFolder = join(import.meta.dir, "run");
const said: string[] = [];
const say = (line: string) => {
  said.push(line);
  console.log(line);
};

const result = await runSensor(readings, DEMO_TIMINGS, say);

mkdirSync(runFolder, { recursive: true });
writeFileSync(join(runFolder, "output.txt"), `${said.join("\n")}\n`);
writeFileSync(join(runFolder, "hub.json"), `${JSON.stringify(result.onHub, null, 2)}\n`);
process.exit(result.hasNewest ? 0 : 1);
