import { expect, test } from "bun:test";
import { hashSecret, isSameSecret } from "../../utils/crypto";
import { readStringField } from "../../utils/request";

test("isSameSecret", () => {
  expect(isSameSecret("abc", "abc")).toBe(true);
  expect(isSameSecret("abc", "abd")).toBe(false);
  expect(isSameSecret("abc", "abcd")).toBe(false);
  expect(isSameSecret("", "")).toBe(true);
});

test("hashSecret is stable and doesn't contain the secret", () => {
  expect(hashSecret("secret")).toBe(hashSecret("secret"));
  expect(hashSecret("secret")).not.toContain("secret");
  expect(hashSecret("secret")).not.toBe(hashSecret("secret2"));
});

test.each([
  ["a trimmed value", { name: "  atlas " }, "atlas"],
  ["a missing field", { other: "x" }, null],
  ["a blank value", { name: "   " }, null],
  ["a number", { name: 5 }, null],
  ["not an object", "name", null],
  ["null", null, null],
])("readStringField reads %s", (_label, body, expectedValue) => {
  expect(readStringField(body, "name")).toBe(expectedValue);
});
