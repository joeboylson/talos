// tv-sign-in: a TV signs in to a streaming service with a code typed on a phone.
// Run from the repo root: make example EXAMPLE=tv-sign-in
import { join } from "node:path";
import { collectLines, keepRun } from "../kit/kit";
import type { Viewer } from "./hub";
import { runTvSignIn } from "./tv";

const viewers = (await Bun.file(join(import.meta.dir, "data", "viewers.json")).json()) as Viewer[];
const { said, say } = collectLines();
const run = await runTvSignIn(viewers, "Living room TV", "rosa", say);
keepRun(join(import.meta.dir, "run"), said, { "paired-tvs": run.pairedTvs });
console.log(`\nThe run is in ${join(import.meta.dir, "run")}`);
