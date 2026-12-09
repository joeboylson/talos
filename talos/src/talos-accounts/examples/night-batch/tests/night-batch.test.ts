import { expect, test } from "bun:test";
import { runBatch, type BatchData } from "../batch";
import { nightLines } from "../view";

const data: BatchData = await Bun.file(`${import.meta.dir}/../data/batch.json`).json();

test("the batch moves to studio at home's limit and back once home resets", async () => {
  const runs = await runBatch(data);
  expect(runs.map(({ account }) => account)).toEqual(["home", "home", "home", "home", "studio", "home", "home", "home"]);
  expect(runs.map(({ reason }) => reason).filter((reason) => reason.startsWith("moved"))).toEqual(["moved", "moved-back"]);
  expect(runs.every(({ envNames }) => envNames.join() === "CLAUDE_CODE_OAUTH_TOKEN")).toBe(true);
});

test("the night's lines say each move and never show a login", async () => {
  const lines = nightLines(await runBatch(data));
  expect(lines).toContain("        → studio: home reached its limit");
  expect(lines).toContain("        → back to home: its limit reset");
  expect(lines.join("\n")).not.toContain("dummy-login");
});

test("rules that can't be read stop the batch before it starts", async () => {
  await expect(runBatch({ ...data, rules: { kind: "switch" } })).rejects.toThrow("the batch's rules: order");
});
