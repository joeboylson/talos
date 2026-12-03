// translations: a rushed report is turned back, and a document that can't be
// done waits for a person. Run from the repo root: make example EXAMPLE=translations
import { join } from "node:path";
import { keepRun } from "../kit/kit";
import { runDesk } from "./desk";

const said: string[] = [];
const say = (line: string) => void (said.push(line), console.log(line));
const board = runDesk(await Bun.file(join(import.meta.dir, "data", "pipeline.json")).json(), await Bun.file(join(import.meta.dir, "data", "documents.json")).json(), say);
keepRun(join(import.meta.dir, "run"), said, board);
console.log(`\nThe run is in ${join(import.meta.dir, "run")}`);
