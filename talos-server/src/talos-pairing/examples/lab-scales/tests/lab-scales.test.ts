import { expect, test } from "bun:test";
import { runLab } from "../lab";
import { describeEvent, ownersOf } from "../view";

test("a record line says who entered which code and what happened", () => {
  expect(describeEvent({ kind: "entered", who: "Ana", scale: "s1", result: "no-such-code" })).toBe("Ana enters s1's code: no-such-code");
});

test("a code links once, a key comes once and only after approval, and a code past its time is gone", async () => {
  const events = await runLab({ technicians: ["Ana", "Ben"], scales: ["s1", "s2", "s3"] }, () => {});
  const results = events.flatMap((event) => (event.kind === "entered" || event.kind === "collect" ? [`${event.scale} ${event.result}`] : []));
  expect(results).toEqual([
    "s1 not-approved",
    "s1 linked",
    "s1 no-such-code",
    "s1 key",
    "s1 not-approved",
    "s2 linked",
    "s2 key",
    "s3 no-such-code",
    "s3 not-approved",
  ]);
  expect(ownersOf(events)).toEqual({ s1: "Ana", s2: "Ben" });
});
