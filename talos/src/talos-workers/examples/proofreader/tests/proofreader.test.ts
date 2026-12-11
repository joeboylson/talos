import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { replayWorker } from "../../kit/run-example";
import expected from "../expected.json";
import { PROOFREADER, proofreaderView, readFixes } from "../view";

const exampleFolder = join(import.meta.dir, "..");

describe("proofreader", () => {
  test("the recorded run, replayed through runWorker, finds every planted mistake with only read tools", async () => {
    const result = await replayWorker(exampleFolder, PROOFREADER);
    expect(result).toMatchObject({ outcome: "finished", turnedDown: [], toolsOffered: ["Read", "Grep", "Glob"] });
    const wrongWords = readFixes(result.reply).map(({ wrong }) => wrong);
    expect(wrongWords.sort()).toEqual([...expected.typos].sort());
    expect(proofreaderView(result)[0]).toBe("5 mistakes found");
  });

  test("fixes are read from plain, listed or quoted lines, and other lines are left out", () => {
    const reply = ["Here you go:", "chapter-1.md:3: teh -> the", "- `chapter-2.md:10: recieve -> receive`", "no mistakes elsewhere"].join("\n");
    expect(readFixes(reply)).toEqual([
      { file: "chapter-1.md", line: 3, wrong: "teh", right: "the" },
      { file: "chapter-2.md", line: 10, wrong: "recieve", right: "receive" },
    ]);
  });
});
