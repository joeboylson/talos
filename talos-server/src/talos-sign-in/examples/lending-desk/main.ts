// lending-desk: a librarian signs out of every shared computer at once.
// Run from the repo root: make example EXAMPLE=lending-desk
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDesk } from "./desk";
import type { Desk } from "./view";

const desk = JSON.parse(readFileSync(join(import.meta.dir, "data", "desk.json"), "utf8")) as Desk;
const runFolder = join(import.meta.dir, "run");
const said: string[] = [];
const say = (line: string) => {
  said.push(line);
  console.log(line);
};

const result = await runDesk(desk, say);

mkdirSync(runFolder, { recursive: true });
writeFileSync(join(runFolder, "output.txt"), `${said.join("\n")}\n`);
writeFileSync(join(runFolder, "screens.json"), `${JSON.stringify(result.moments, null, 2)}\n`);
