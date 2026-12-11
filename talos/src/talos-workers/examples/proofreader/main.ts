// proofreader: a worker that may only read checks a manuscript for spelling
// mistakes and lists them; the manuscript stays as it was.
// Run from the repo root: make example EXAMPLE=proofreader
import { runExampleWorker } from "../kit/run-example";
import { PROOFREADER, proofreaderView } from "./view";

const { result, work } = await runExampleWorker(import.meta.dir, PROOFREADER);
console.log([...proofreaderView(result), `${work} has what it read.`].join("\n"));
