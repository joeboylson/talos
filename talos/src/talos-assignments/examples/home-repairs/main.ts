// home-repairs: a repair list saved to a file, and a second day that picks up
// from the file alone. Run from the repo root: make example EXAMPLE=home-repairs
import { join } from "node:path";
import { keepRun } from "../kit/kit";
import { firstDay, secondDay } from "./repairs";

const said: string[] = [];
const say = (line: string) => void (said.push(line), console.log(line));
const saved = firstDay(await Bun.file(join(import.meta.dir, "data", "pipeline.json")).json(), await Bun.file(join(import.meta.dir, "data", "jobs.json")).json(), say);
const board = secondDay(saved, say);
keepRun(join(import.meta.dir, "run"), said, board);
console.log(`\nThe run is in ${join(import.meta.dir, "run")}`);
