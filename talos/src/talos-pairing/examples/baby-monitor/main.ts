// baby-monitor: someone else types the code first, and the parent says no.
// Run from the repo root: make example EXAMPLE=baby-monitor
import { join } from "node:path";
import { collectLines, keepRun } from "../kit/kit";
import { runMonitor, type Household } from "./monitor";

const household = (await Bun.file(join(import.meta.dir, "data", "household.json")).json()) as Household;
const { said, say } = collectLines();
await runMonitor(household, say);
keepRun(join(import.meta.dir, "run"), said);
console.log(`\nThe run is in ${join(import.meta.dir, "run")}`);
