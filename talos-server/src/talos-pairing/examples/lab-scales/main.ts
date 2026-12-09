// lab-scales: a lab links its scales, and every "only once" rule gets tried.
// Run from the repo root: make example EXAMPLE=lab-scales
import { join } from "node:path";
import { collectLines, keepRun } from "../kit/kit";
import { runLab, type Lab } from "./lab";
import { ownersOf } from "./view";

const lab = (await Bun.file(join(import.meta.dir, "data", "lab.json")).json()) as Lab;
const { said, say } = collectLines();
const events = await runLab(lab, say);
keepRun(join(import.meta.dir, "run"), said, { owners: ownersOf(events) });
console.log(`\nThe run is in ${join(import.meta.dir, "run")}`);
