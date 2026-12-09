import { describe, expect, test } from "bun:test";
import { buildIdentifier, buildPagePath, isIdentifierName, isSessionNameText, pickUniqueName, toIdentifierName, toSessionName } from "../../identifiers";
import { LIMITS } from "../../limits";

describe("identifiers", () => {
  test("build joins the parts after the root", () => {
    expect(buildIdentifier(["machines", "work-mac", "sessions", "fix-login"])).toBe("talos:machines:work-mac:sessions:fix-login");
    expect(buildIdentifier([])).toBe("talos");
  });

  test("page paths use the same parts", () => {
    expect(buildPagePath(["machines", "work-mac"])).toBe("/machines/work-mac");
    expect(buildPagePath(["settings"])).toBe("/settings");
  });
});

describe("toIdentifierName", () => {
  test.each([
    ["work-mac", "work-mac"],
    ["Joe's MacBook Pro.local", "joes-macbook-pro"],
    ["Joes-MacBook-Pro.local", "joes-macbook-pro"],
    ["  spark  ", "spark"],
    ["my_project (v2)", "my-project-v2"],
    ["ATLAS", "atlas"],
    ["---", "unnamed"],
    ["", "unnamed"],
    ["日本", "unnamed"],
    ["my.local.box", "my-local-box"],
  ])("%p becomes %p", (text, expected) => {
    expect(toIdentifierName(text)).toBe(expected);
  });

  test("long names are cut without a trailing dash", () => {
    const longName = toIdentifierName(`${"a".repeat(39)} b`);
    expect(longName.length).toBeLessThanOrEqual(40);
    expect(longName.endsWith("-")).toBe(false);
  });
});

describe("pickUniqueName", () => {
  test("a free name is kept", () => {
    expect(pickUniqueName("work-mac", ["spark"])).toBe("work-mac");
  });

  test("a taken name gets the next free number", () => {
    expect(pickUniqueName("work-mac", ["work-mac"])).toBe("work-mac-2");
    expect(pickUniqueName("work-mac", ["work-mac", "work-mac-2"])).toBe("work-mac-3");
    expect(pickUniqueName("work-mac", ["work-mac", "work-mac-3"])).toBe("work-mac-2");
  });
});

test("pickUniqueName keeps a numbered name within the identifier limit", () => {
  const longest = "a".repeat(LIMITS.maxIdentifierLength);
  const numbered = pickUniqueName(longest, [longest]);
  expect(numbered.length).toBe(LIMITS.maxIdentifierLength);
  expect(numbered.endsWith("-2")).toBe(true);
  expect(isIdentifierName(numbered)).toBe(true);
  expect(pickUniqueName(longest, [longest, numbered])).toBe(`${"a".repeat(LIMITS.maxIdentifierLength - 2)}-3`);
});

test("a numbered long name never has a dash before its number", () => {
  const longName = `${"a".repeat(LIMITS.maxIdentifierLength - 3)}-bb`;
  expect(pickUniqueName(longName, [longName])).toBe(`${"a".repeat(LIMITS.maxIdentifierLength - 3)}-2`);
});

test.each([
  ["fix-login", true],
  ["../..", false],
  ["Fix Login", false],
  ["", false],
  [5, false],
])("isIdentifierName %p", (value, expected) => {
  expect(isIdentifierName(value)).toBe(expected);
});

describe("session names", () => {
  test.each([
    ["fix login @ work", true],
    ["a\nb", false],
    ["a\u200bb", false],
    ["a\u202eb", false],
    ["a\u2028b", false],
    ["a\u2029b", false],
    ["\ufeffa", false],
  ])("isSessionNameText %p", (value, expected) => {
    expect(isSessionNameText(value)).toBe(expected);
  });

  test("toSessionName turns runs of unshown characters into one space, then trims", () => {
    expect(toSessionName("\u200bfix\u200b\u202e\nlogin\u2028")).toBe("fix login");
  });
});
