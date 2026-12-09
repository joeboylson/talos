// thermostats: a home's thermostats and the family's phone, through one hub.
// Run from the repo root: make example EXAMPLE=thermostats
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runHomes, type HomesData } from "./homes";

const data = JSON.parse(readFileSync(join(import.meta.dir, "data", "homes.json"), "utf8")) as HomesData;
const runFolder = join(import.meta.dir, "run");
const said: string[] = [];
const say = (line: string) => {
  said.push(line);
  console.log(line);
};

const result = await runHomes(data, say);

mkdirSync(runFolder, { recursive: true });
writeFileSync(join(runFolder, "output.txt"), `${said.join("\n")}\n`);
writeFileSync(join(runFolder, "phone.json"), `${JSON.stringify(result.phoneList, null, 2)}\n`);
process.exit(result.isWarmed && result.isRefused ? 0 : 1);
