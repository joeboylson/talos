// recipe-box's pure part: the worker's job, and what's shown for how it went.
import { READ_TOOLS, type WorkerResult } from "../../index";
import type { ExampleWorker } from "../kit/run-example";
import { summaryLines } from "../kit/view";

// Too little time for the whole box, on purpose: the job is cut off.
export const RECIPE_BOX: ExampleWorker = {
  message: [
    "Check every recipe in recipes/, one at a time, carefully.",
    "For each, list anything the method uses that isn't in its ingredients.",
    "Reply with one line per recipe: file: what's missing (or: fine).",
  ].join("\n"),
  set: READ_TOOLS,
  timeoutMs: 5_000,
};

export const recipeBoxView = (result: WorkerResult): string[] => {
  const wasCutOff = result.outcome === "stopped" && result.cause === "timeout";
  const headline = wasCutOff
    ? `cut off after ${result.seconds}s: the box was only partly checked, and the worker was stopped with all it started`
    : result.reply;
  return [headline, "", ...summaryLines(result)];
};
