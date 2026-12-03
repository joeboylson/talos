import { expect, test } from "bun:test";
import { runBakery } from "../bake";

test("both orders end ready, the rye after going back to baking with the taster's note", async () => {
  const said: string[] = [];
  const board = runBakery(await Bun.file(`${import.meta.dir}/../data/pipeline.json`).json(), await Bun.file(`${import.meta.dir}/../data/orders.json`).json(), (line) => said.push(line));
  expect(board.tasks.map(({ step, status }) => [step, status])).toEqual([["ready", "done"], ["ready", "done"]]);
  expect(said[0]).toContain("Not without a yes");
  const rye = board.assignments.filter(({ task }) => task === "rye-1").map(({ step }) => step);
  expect(rye).toEqual(["baking", "tasting", "baking", "tasting"]);
  expect(said.at(-1)).toBe("Reports still to look at: 0");
  expect(board.notes).toEqual([expect.objectContaining({ task: "rye-1", text: "Sam asked for mild" })]);
});
