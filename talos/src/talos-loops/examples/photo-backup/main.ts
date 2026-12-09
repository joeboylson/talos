// photo-backup: a laptop backs up its photos every 15 minutes, through a
// slow backup and a shut lid. Run from the repo root: make example EXAMPLE=photo-backup
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runPhotoBackup } from "./backup";

const runFolder = join(import.meta.dir, "run");
const said: string[] = [];
const say = (line: string) => {
  said.push(line);
  console.log(line);
};

const result = await runPhotoBackup(join(import.meta.dir, "data"), runFolder, say);
writeFileSync(join(runFolder, "output.txt"), `${said.join("\n")}\n`);
console.log(`\nBacked up: ${result.backedUp.join(", ")}. The loop and its history are in ${join(runFolder, "loops")}`);
