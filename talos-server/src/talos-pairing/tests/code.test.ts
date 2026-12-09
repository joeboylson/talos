import { expect, test } from "bun:test";
import { buildCode, CODE_ALPHABET, createCode, normalizeCode } from "../code";

test("buildCode maps bytes onto the alphabet in two groups", () => {
  expect(buildCode(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]))).toBe("ABCD-EFGH");
  expect(buildCode(new Uint8Array([31, 32, 63, 255, 0, 0, 0, 0]))).toBe("9A99-AAAA");
});

test("createCode uses only the readable alphabet", () => {
  const code = createCode();
  expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  expect([...code.replace("-", "")].every((letter) => CODE_ALPHABET.includes(letter))).toBe(true);
});

test.each([
  ["ABCD-EFGH", "ABCD-EFGH"],
  ["abcd-efgh", "ABCD-EFGH"],
  ["abcdefgh", "ABCD-EFGH"],
  [" ab cd ef gh ", "ABCD-EFGH"],
])("normalizeCode(%p) is %p", (typedCode, expectedCode) => {
  expect(normalizeCode(typedCode)).toBe(expectedCode);
});
