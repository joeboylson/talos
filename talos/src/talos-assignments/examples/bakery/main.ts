// bakery: orders go through baking and tasting, and one is sent back.
// Run from the repo root: make example EXAMPLE=bakery
import { join } from "node:path";
import { keepRun } from "../kit/kit";
import { runBakery } from "./bake";

const said: string[] = [];
const say = (line: string) => void (said.push(line), console.log(line));
const board = runBakery(await Bun.file(join(import.meta.dir, "data", "pipeline.json")).json(), await Bun.file(join(import.meta.dir, "data", "orders.json")).json(), say);
keepRun(join(import.meta.dir, "run"), said, board);
console.log(`\nThe run is in ${join(import.meta.dir, "run")}`);
