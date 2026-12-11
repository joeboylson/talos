import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { replayWorker } from "../../kit/run-example";
import { RECIPE_BOX, recipeBoxView } from "../view";

const exampleFolder = join(import.meta.dir, "..");
// The replay waits as the cut-off run did; a test needn't wait the whole time.
const SHORT_TIMEOUT_MS = 1000;

describe("recipe-box", () => {
  test("the recorded run, cut off before its result, is stopped by the timeout with no reply", async () => {
    const result = await replayWorker(exampleFolder, RECIPE_BOX, SHORT_TIMEOUT_MS);
    expect(result).toMatchObject({ outcome: "stopped", cause: "timeout", reply: "", turnedDown: [] });
    expect(result.usage).not.toBeNull();
    expect(recipeBoxView(result)[0]).toStartWith("cut off after");
  }, 15_000);

  test("a run that finished in time shows its reply", () => {
    const result = { outcome: "finished" as const, reply: "pancakes.md: butter", turnedDown: [], toolsOffered: [], usage: null, seconds: 3 };
    expect(recipeBoxView(result)[0]).toBe("pancakes.md: butter");
  });
});
