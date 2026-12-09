import { expect, test } from "bun:test";
import { dismissProgress, isProgressVisible, parseProgressShown } from "@/progress-shown";

test("progress shows unless it's turned off or that report was dismissed; a newer one shows again", () => {
  const shown = parseProgressShown(null);
  expect(isProgressVisible(shown, "m1:web", "p1")).toBe(true);
  const dismissed = dismissProgress(shown, "m1:web", "p1");
  expect(isProgressVisible(dismissed, "m1:web", "p1")).toBe(false);
  expect(isProgressVisible(dismissed, "m1:web", "p2")).toBe(true);
  expect(isProgressVisible(dismissed, "m1:api", "p1")).toBe(true);
  expect(isProgressVisible({ ...dismissed, isShown: false }, "m1:api", "p9")).toBe(false);
});

test("what's stored is read back, anything unreadable shows everything, and only the newest 50 dismissals are kept", () => {
  const kept = dismissProgress({ isShown: false, dismissed: {} }, "m1:web", "p1");
  expect(parseProgressShown(JSON.stringify(kept))).toEqual(kept);
  for (const bad of ["{", "[]", "5", JSON.stringify({ dismissed: { a: 1 } })]) expect(parseProgressShown(bad)).toEqual({ isShown: true, dismissed: {} });
  const many = Array.from({ length: 60 }, (_, index) => index).reduce((shown, index) => dismissProgress(shown, `m:${index}`, "p"), parseProgressShown(null));
  expect(Object.keys(many.dismissed)).toHaveLength(50);
  expect(many.dismissed["m:59"]).toBe("p");
  expect(many.dismissed["m:0"]).toBeUndefined();
});
