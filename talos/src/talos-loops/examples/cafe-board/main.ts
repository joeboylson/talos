// cafe-board: two café screens show the specials, each on its own loop,
// through a day of changes. Run from the repo root: make example EXAMPLE=cafe-board
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCafeBoard } from "./board";

const runFolder = join(import.meta.dir, "run");
const said: string[] = [];
const say = (line: string) => {
  said.push(line);
  console.log(line);
};

await runCafeBoard(join(import.meta.dir, "data"), runFolder, say);
writeFileSync(join(runFolder, "output.txt"), `${said.join("\n")}\n`);
console.log(`\nThe screens are in ${join(runFolder, "screens")}, the loops in ${join(runFolder, "loops")}`);
