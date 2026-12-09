// office-printers: a morning's new printers ask to join at once, and the limits hold.
// Run from the repo root: make example EXAMPLE=office-printers
import { join } from "node:path";
import { collectLines, keepRun } from "../kit/kit";
import { runOffice } from "./office";
import type { Printer } from "./view";

const printers = (await Bun.file(join(import.meta.dir, "data", "printers.json")).json()) as Printer[];
const { said, say } = collectLines();
const run = await runOffice(printers, say);
keepRun(join(import.meta.dir, "run"), said, { rounds: run });
console.log(`\nThe run is in ${join(import.meta.dir, "run")}`);
