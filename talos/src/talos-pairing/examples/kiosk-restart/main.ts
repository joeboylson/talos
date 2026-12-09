// kiosk-restart: a kiosk keeps its code through a power cut, and gets a new one when it runs out.
// Run from the repo root: make example EXAMPLE=kiosk-restart
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { collectLines, keepRun } from "../kit/kit";
import { runKiosk, type Kiosk } from "./kiosk";

const kiosk = (await Bun.file(join(import.meta.dir, "data", "kiosk.json")).json()) as Kiosk;
const runFolder = join(import.meta.dir, "run");
const { said, say } = collectLines();
mkdirSync(runFolder, { recursive: true });
await runKiosk(kiosk, runFolder, say);
keepRun(runFolder, said);
console.log(`\nThe run is in ${runFolder}`);
