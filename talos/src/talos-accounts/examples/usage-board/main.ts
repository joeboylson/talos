// usage-board: a design office's Claude accounts on one board.
// Run from the repo root: make example EXAMPLE=usage-board
import { join } from "node:path";
import { START_MS, clockText, keepRun } from "../kit/kit";
import { readOffice, type OfficeData } from "./board";
import { boardLines } from "./view";

const data: OfficeData = await Bun.file(join(import.meta.dir, "data", "office.json")).json();
const check = await readOffice(data);
const said = [`Usage at ${clockText(START_MS)}`, "", ...boardLines(data.accounts.map(({ name }) => name), check, START_MS)];
said.forEach((line) => console.log(line));
const runFolder = join(import.meta.dir, "run");
keepRun(runFolder, said, { "usage.json": `${JSON.stringify(check, null, 2)}\n` });
console.log(`The run is in ${runFolder}`);
