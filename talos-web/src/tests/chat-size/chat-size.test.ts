import { expect, test } from "bun:test";
import { CHAT_SIZES, parseChatSize, stepChatSize } from "@/chat-size";

test("a stored size is read back, and anything else is the normal size", () => {
  expect(parseChatSize("1.3")).toBe(1.3);
  expect(parseChatSize(null)).toBe(1);
  expect(parseChatSize("7")).toBe(1);
});

test("sizes step up and down one at a time, and stop at either end", () => {
  expect(stepChatSize(1, 1)).toBe(1.15);
  expect(stepChatSize(1, -1)).toBe(0.85);
  expect(stepChatSize(CHAT_SIZES[0], -1)).toBe(CHAT_SIZES[0]);
  expect(stepChatSize(CHAT_SIZES.at(-1)!, 1)).toBe(CHAT_SIZES.at(-1)!);
});
