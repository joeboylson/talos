import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runChat, type Teams } from "../chat";
import { canAsk, describeChat } from "../view";

const teams = JSON.parse(readFileSync(join(import.meta.dir, "..", "data", "teams.json"), "utf8")) as Teams;

test("a member asks only their team's bots, and a chat reads answers and refusals", () => {
  expect(canAsk("design", "design")).toBe(true);
  expect(canAsk("design", "ops")).toBe(false);
  expect(canAsk("design", undefined)).toBe(false);
  expect(describeChat("mia", [{ type: "bots" }, { type: "answer", bot: "weather-bot", text: "rain" }, { type: "refused", bot: "pager-bot" }])).toEqual([
    "mia ← weather-bot: rain",
    "mia ← hub: pager-bot isn't one of your team's bots",
  ]);
});

test("answers reach only who asked, a stolen id is dropped, a flood is cut, and members close on expiry and sign-out", async () => {
  const result = await runChat(teams, () => {});
  expect(result.chats).toEqual({
    mia: [{ type: "answer", bot: "weather-bot", text: teams.replies["weather-bot"] }],
    noah: [
      { type: "refused", bot: "pager-bot" },
      { type: "answer", bot: "standup-bot", text: teams.replies["standup-bot"] },
    ],
  });
  expect(result.miaAnswers).toBe(1);
  // The bot's answer used one message of its budget, so 19 of 20 get through.
  expect(result.chatterHeard).toBe(19);
  expect(result.isOliClosed).toBe(true);
  expect(result.isDesignClosed).toBe(true);
}, 10_000);
