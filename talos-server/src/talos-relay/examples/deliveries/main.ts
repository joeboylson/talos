// deliveries: two courier companies' dispatch boards, through one hub.
// Run from the repo root: make example EXAMPLE=deliveries
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDay, type Day } from "./dispatch";

const day = JSON.parse(readFileSync(join(import.meta.dir, "data", "day.json"), "utf8")) as Day;
const runFolder = join(import.meta.dir, "run");
const said: string[] = [];
const say = (line: string) => {
  said.push(line);
  console.log(line);
};

const boards = await runDay(day, say);

mkdirSync(runFolder, { recursive: true });
writeFileSync(join(runFolder, "output.txt"), `${said.join("\n")}\n`);
const asObject = (board: ReadonlyMap<string, unknown>) => Object.fromEntries(board);
writeFileSync(
  join(runFolder, "boards.json"),
  `${JSON.stringify({ swiftDesk: asObject(boards.swiftDesk), nightDesk: asObject(boards.nightDesk), pedalDesk: asObject(boards.pedalDesk) }, null, 2)}\n`,
);
process.exit(boards.pedalDesk.size === 1 && boards.nightDesk.size === 1 ? 0 : 1);
