import { expect, test } from "bun:test";
import { createDeviceKey, formatDeviceKey, parseDeviceKey } from "../index";

test("a formatted key parses back to itself", () => {
  const key = createDeviceKey();
  expect(parseDeviceKey(formatDeviceKey(key))).toEqual(key);
});

test("each new key is different", () => {
  const firstKey = createDeviceKey();
  const secondKey = createDeviceKey();
  expect(firstKey.deviceId).not.toBe(secondKey.deviceId);
  expect(firstKey.secret).not.toBe(secondKey.secret);
});

test.each([
  ["nothing", ""],
  ["no secret", "id"],
  ["empty secret", "id."],
  ["empty id", ".secret"],
  ["too many parts", "id.secret.extra"],
  ["an id that isn't a UUID", "id.secret"],
  ["a huge id", `${"a".repeat(3000)}.secret`],
  ["an upper-case UUID", "6F1C2B9E-3D4A-4B5C-8D6E-7F8091A2B3C4.secret"],
])("rejects %s", (_label, keyText) => {
  expect(parseDeviceKey(keyText)).toBeNull();
});
