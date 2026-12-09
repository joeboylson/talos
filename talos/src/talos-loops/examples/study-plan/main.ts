// study-plan: a week of study reminders before an exam, on schedules and limits.
// Run from the repo root: make example EXAMPLE=study-plan
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { planWeek, type Plan } from "./plan";
import { showWeek } from "./view";

const plan = JSON.parse(readFileSync(join(import.meta.dir, "data", "plan.json"), "utf8")) as Plan;
const runFolder = join(import.meta.dir, "run");
const lines = showWeek(planWeek(plan));
console.log(lines.join("\n"));

rmSync(runFolder, { recursive: true, force: true });
mkdirSync(runFolder, { recursive: true });
writeFileSync(join(runFolder, "calendar.txt"), `${lines.join("\n")}\n`);
console.log(`\nThe calendar is in ${join(runFolder, "calendar.txt")}`);
