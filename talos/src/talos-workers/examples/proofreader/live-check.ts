// proofreader's live check: a real worker finds the planted mistakes and
// changes nothing. Run: make live-examples LIVE_ONLY=proofreader (MODE=record also saves the run).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checker } from "../kit/live";
import { runExampleWorker } from "../kit/run-example";
import expected from "./expected.json";
import { PROOFREADER, readFixes } from "./view";

const { check, done } = checker();
const { result, work } = await runExampleWorker(import.meta.dir, PROOFREADER);
const found = readFixes(result.reply).map(({ wrong }) => wrong);
check("it finished", result.outcome === "finished", `${result.outcome} ${result.cause ?? ""}`);
check("every planted mistake is found", expected.typos.every((typo) => found.includes(typo)), found.join(", "));
const unchanged = ["chapter-1.md", "chapter-2.md"].every(
  (file) => readFileSync(join(work, "manuscript", file), "utf8") === readFileSync(join(import.meta.dir, "data", "manuscript", file), "utf8"),
);
check("the manuscript is unchanged", unchanged);
done();
