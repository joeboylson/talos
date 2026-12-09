import { expect, test } from "bun:test";
import { runTvSignIn } from "../tv";
import { typeOnPhone } from "../view";

const VIEWERS = [{ viewerId: "rosa", name: "Rosa", continueWatching: ["Night Trains"] }];

test("a phone's lowercase, spaced typing is how the code gets entered", () => {
  expect(typeOnPhone("ABCD-EFGH")).toBe(" abcd efgh ");
});

test("the TV signs in as whoever typed the code, gets one key, and only that key loads the shows", async () => {
  const lines: string[] = [];
  const run = await runTvSignIn(VIEWERS, "Den TV", "rosa", (line) => lines.push(line));
  expect(run.shows).toEqual(["Night Trains"]);
  expect(run.strangerStatus).toBe(401);
  expect(run.pairedTvs).toHaveLength(1);
  expect(lines).toContain("TV:    signed in as Rosa");
  expect(lines).toContain("TV:    got its key, collecting again: 404");
  // The hub keeps only a hash of the key's secret.
  expect(JSON.stringify(run.pairedTvs)).toContain("keyHash");
});
