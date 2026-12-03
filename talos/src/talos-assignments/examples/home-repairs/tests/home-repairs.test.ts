import { expect, test } from "bun:test";
import { firstDay, secondDay } from "../repairs";

test("the second day starts from the saved file alone and finishes what was open", async () => {
  const said: string[] = [];
  const saved = firstDay(await Bun.file(`${import.meta.dir}/../data/pipeline.json`).json(), await Bun.file(`${import.meta.dir}/../data/jobs.json`).json(), (line) => said.push(line));
  expect(said).toContain("  read Alex's report on kitchen-tap (completed)");
  expect(said).toContain("  give gutter to someone");
  expect(said).not.toContain("  give kitchen-tap to someone");
  const board = secondDay(saved, (line) => said.push(line));
  expect(board.tasks.map(({ id, step }) => [id, step])).toEqual([["kitchen-tap", "fixed"], ["hall-light", "fixed"], ["gutter", "fixing"]]);
  expect(said.at(-1)).toBe("  give gutter to someone");
});
