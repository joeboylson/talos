import { describe, expect, test } from "bun:test";
import { applyToCopy, describeCopy, isInSync } from "../copy";
import { runNotesSync } from "../sync";

const NOTES = [
  { name: "groceries.md", text: "- lemons\n" },
  { name: "trip.md", text: "- book the ferry\n" },
];

describe("the hub's copy", () => {
  test("takes notes as they come and forgets a name no longer listed", () => {
    const withNotes = applyToCopy({}, { type: "notes", notes: NOTES });
    expect(isInSync(withNotes, NOTES)).toBe(true);
    const afterRemoval = applyToCopy(withNotes, { type: "index", names: ["trip.md"] });
    expect(afterRemoval).toEqual({ "trip.md": "- book the ferry\n" });
    expect(describeCopy(afterRemoval, NOTES)).toBe("the hub has 1 of 2 notes as they are on the laptop");
  });
});

test("after an edit and a hub that restarts and forgets everything, the hub has every note, edit included", async () => {
  const said: string[] = [];
  const result = await runNotesSync(
    NOTES,
    { pingEveryMs: 50, hubDownForMs: 100, waitMs: 5000, link: { silentAfterMs: 200, firstRetryMs: 20, longestRetryMs: 100, closeWaitMs: 20 } },
    (line) => said.push(line),
  );
  expect(result.isInSync).toBe(true);
  expect(result.copy["trip.md"]).toBe("- book the ferry\n- buy a lantern\n");
  expect(said.at(-1)).toBe("back: the hub has 2 of 2 notes as they are on the laptop");
}, 10_000);
