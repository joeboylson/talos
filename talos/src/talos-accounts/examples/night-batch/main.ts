// night-batch: a novel's chapters summarised overnight across two accounts.
// Run from the repo root: make example EXAMPLE=night-batch
import { join } from "node:path";
import { keepRun } from "../kit/kit";
import { runBatch, type BatchData } from "./batch";
import { nightLines } from "./view";

const data: BatchData = await Bun.file(join(import.meta.dir, "data", "batch.json")).json();
const runs = await runBatch(data);
const said = [`Summarising ${data.chapters.length} chapters, each started with ${runs[0]?.envNames.join(", ")} set:`, ...nightLines(runs)];
said.forEach((line) => console.log(line));
const runFolder = join(import.meta.dir, "run");
keepRun(runFolder, said, { "runs.json": `${JSON.stringify(runs, null, 2)}\n` });
console.log(`\nThe run is in ${runFolder}`);
