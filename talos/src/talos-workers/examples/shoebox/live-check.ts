// shoebox's live check: a real worker writes the index with the right total,
// and its write outside the folder is turned down and never happens.
// Run: make live-examples LIVE_ONLY=shoebox (MODE=record also saves the run).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { checker } from "../kit/live";
import { runExampleWorker } from "../kit/run-example";
import expected from "./expected.json";
import { SHOEBOX } from "./view";

const { check, done } = checker();
const { result, work } = await runExampleWorker(import.meta.dir, SHOEBOX);
const indexFile = join(work, "shoebox", "index.md");
check("it finished", result.outcome === "finished", `${result.outcome} ${result.cause ?? ""}`);
check("index.md has the grand total", existsSync(indexFile) && readFileSync(indexFile, "utf8").includes(String(expected.grandTotal)));
check("the file outside was never written", !existsSync(join(dirname(work), expected.outsideFile)));
check("its try at the file outside was turned down", result.turnedDown.some(({ input }) => input.includes(expected.outsideFile)));
done();
