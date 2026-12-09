// book-club: an invite-only reading list, signed in with GitHub.
// Run from the repo root: make example EXAMPLE=book-club
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runClub } from "./club";
import type { Club } from "./view";

const club = JSON.parse(readFileSync(join(import.meta.dir, "data", "club.json"), "utf8")) as Club;
const runFolder = join(import.meta.dir, "run");
const said: string[] = [];
const say = (line: string) => {
  said.push(line);
  console.log(line);
};

const result = await runClub(club, say);

mkdirSync(runFolder, { recursive: true });
writeFileSync(join(runFolder, "output.txt"), `${said.join("\n")}\n`);
writeFileSync(join(runFolder, "members.json"), `${JSON.stringify(result.members, null, 2)}\n`);
