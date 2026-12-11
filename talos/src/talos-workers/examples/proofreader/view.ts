// proofreader's pure part: the worker's job, and what's shown for its reply.
import { READ_TOOLS, type WorkerResult } from "../../index";
import type { ExampleWorker } from "../kit/run-example";
import { summaryLines } from "../kit/view";

export const PROOFREADER: ExampleWorker = {
  message: [
    "Proofread the chapters in manuscript/. Don't change anything.",
    "Reply with one line per spelling mistake and nothing else, like:",
    "chapter-1.md:3: teh -> the",
  ].join("\n"),
  set: READ_TOOLS,
  timeoutMs: 3 * 60_000,
};

export type Fix = { file: string; line: number; wrong: string; right: string };

const FIX_LINE = /^\s*(?:[-*]\s*)?`?([\w./-]+\.md):(\d+):\s*(.+?)\s*->\s*(.+?)`?\s*$/;

export const readFixes = (reply: string): Fix[] =>
  reply.split("\n").flatMap((line) => {
    const match = FIX_LINE.exec(line);
    return match ? [{ file: match[1]!, line: Number(match[2]), wrong: match[3]!, right: match[4]! }] : [];
  });

export const proofreaderView = (result: WorkerResult): string[] => {
  const fixes = readFixes(result.reply);
  const fixLines = fixes.map(({ file, line, wrong, right }) => `  ${file}:${line}  ${wrong} -> ${right}`);
  return [`${fixes.length} mistakes found`, ...fixLines, "", ...summaryLines(result)];
};
