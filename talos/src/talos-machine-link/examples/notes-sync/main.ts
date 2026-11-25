// notes-sync: a laptop keeps a folder of notes on a hub that restarts.
// Run from the repo root: make example EXAMPLE=notes-sync
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEMO_TIMINGS, runNotesSync } from "./sync";

const notesFolder = join(import.meta.dir, "data", "notes");
const runFolder = join(import.meta.dir, "run");
const notes = readdirSync(notesFolder)
  .filter((name) => name.endsWith(".md"))
  .sort()
  .map((name) => ({ name, text: readFileSync(join(notesFolder, name), "utf8") }));

const said: string[] = [];
const say = (line: string) => {
  said.push(line);
  console.log(line);
};

const result = await runNotesSync(notes, DEMO_TIMINGS, say);

// The run is kept to look at: the hub's copy, note by note, and what was said.
rmSync(runFolder, { recursive: true, force: true });
mkdirSync(join(runFolder, "hub"), { recursive: true });
Object.entries(result.copy).forEach(([name, text]) => writeFileSync(join(runFolder, "hub", name), text));
writeFileSync(join(runFolder, "output.txt"), `${said.join("\n")}\n`);
console.log(`\nThe hub's copy is in ${join(runFolder, "hub")}`);
process.exit(result.isInSync ? 0 : 1);
