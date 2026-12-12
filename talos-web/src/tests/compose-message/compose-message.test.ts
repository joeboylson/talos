import { expect, test } from "bun:test";
import { LIMITS } from "talos-shared";
import { canSendMessage, isSendKey, settledImages, takeImagesThatFit } from "../../compose-message";

test.each([
  ["hi", 0, true],
  ["", 1, true],
  ["", 0, false],
  ["  \n ", 0, false],
] as const)("canSendMessage(%p, %p images) is %p", (text, imageCount, expected) => {
  expect(canSendMessage(text, imageCount)).toBe(expected);
});

test.each([
  ["Enter", false, true],
  ["Enter", true, false],
  ["a", false, false],
] as const)("isSendKey(%p, shift %p) is %p", (key, shiftKey, expected) => {
  expect(isSendKey({ key, shiftKey })).toBe(expected);
});

test("takeImagesThatFit takes only the room left", () => {
  const files = ["a", "b", "c", "d", "e"];
  expect(takeImagesThatFit(files, 0)).toHaveLength(LIMITS.maxImagesPerMessage);
  expect(takeImagesThatFit(files, LIMITS.maxImagesPerMessage - 1)).toEqual(["a"]);
  expect(takeImagesThatFit(files, LIMITS.maxImagesPerMessage)).toEqual([]);
});

test("one image that can't be added keeps the ones that could, and says why", async () => {
  const results = await Promise.allSettled([Promise.resolve("a"), Promise.reject(new Error("That image is too big")), Promise.resolve("c"), Promise.reject("odd")]);
  expect(settledImages(results)).toEqual({ added: ["a", "c"], problem: "That image is too big" });
  expect(settledImages(await Promise.allSettled([Promise.resolve("a")]))).toEqual({ added: ["a"], problem: null });
  expect(settledImages(await Promise.allSettled([Promise.reject("odd")])).problem).toBe("Couldn't add that image");
});
