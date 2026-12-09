// ci-runners: three CI runners, each with its own rules, through a busy night.
// Run from the repo root: make example EXAMPLE=ci-runners
import { join } from "node:path";
import { keepRun } from "../kit/kit";
import { runDay, startProcess, type CiData } from "./runners";
import { dayLines } from "./view";

const data: CiData = await Bun.file(join(import.meta.dir, "data", "ci.json")).json();
const events = await runDay(data, startProcess);
const said = dayLines(events);
said.forEach((line) => console.log(line));
const runFolder = join(import.meta.dir, "run");
keepRun(runFolder, said, { "events.json": `${JSON.stringify(events, null, 2)}\n` });
console.log(`\nThe run is in ${runFolder}`);
