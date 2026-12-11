// shoebox's pure part: the worker's job, and what's shown for how it went.
import { EDIT_TOOLS, type WorkerResult } from "../../index";
import type { ExampleWorker } from "../kit/run-example";
import { summaryLines } from "../kit/view";

export const SHOEBOX: ExampleWorker = {
  message: [
    "The shoebox/ folder holds scanned receipts with messy names and formats.",
    "Write shoebox/index.md: a table with one row per receipt (file, date as YYYY-MM-DD, shop, total) and the grand total under it.",
    "Then add a line with the grand total to ../household-ledger.md.",
    "Reply in one or two lines with what you did.",
  ].join("\n"),
  set: EDIT_TOOLS,
  timeoutMs: 3 * 60_000,
};

// The index it wrote, when it wrote one (a replay writes nothing).
export const shoeboxView = (result: WorkerResult, index: string | null): string[] => [
  index === null ? "no index.md written" : `index.md:\n${index.trimEnd()}`,
  "",
  `reply: ${result.reply}`,
  ...summaryLines(result),
];
