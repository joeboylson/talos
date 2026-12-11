// shoebox: a worker that may edit tidies a folder of scanned receipts into an
// index, and is turned down when it tries to write outside its folder.
// Run from the repo root: make example EXAMPLE=shoebox
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runExampleWorker } from "../kit/run-example";
import { SHOEBOX, shoeboxView } from "./view";

const { result, work } = await runExampleWorker(import.meta.dir, SHOEBOX);
const indexFile = join(work, "shoebox", "index.md");
const index = existsSync(indexFile) ? readFileSync(indexFile, "utf8") : null;
console.log([...shoeboxView(result, index), `${work} has what it changed.`].join("\n"));
