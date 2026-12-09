import { describe, expect, test } from "bun:test";
import { readAccountsShown } from "../../accounts";
import { LIMITS } from "../../limits";

const limit = (name: string, percent = 40) => ({ name, percent, resetsAtMs: 1_000 });
const account = (name: string, extra: object = {}) => ({ name, limits: [limit("five-hour"), limit("weekly", 12)], readAtMs: 500, ...extra });
const RULES = { order: ["personal", "work"], moveAt: { "five-hour": 90, weekly: 95 }, isNotifyOnly: false, isMovingBack: true };
const GOOD = { accounts: [account("personal"), account("work")], current: "personal", reason: "held", rules: RULES };

describe("readAccountsShown", () => {
  test("keeps a good report as it is", () => {
    expect(readAccountsShown(GOOD)).toEqual(GOOD);
  });

  test("keeps a report with switching off, no account in use, and usage not read yet", () => {
    const fresh = { accounts: [{ name: "work", limits: [], readAtMs: null }], current: null, reason: "only one", rules: null };
    expect(readAccountsShown(fresh)).toEqual(fresh);
  });

  test("keeps a refused login, a read problem, and a limit with no reset time", () => {
    const troubled = account("work", { isRefused: true, problem: "usage timed out", limits: [{ name: "weekly", percent: 101, resetsAtMs: null }] });
    expect(readAccountsShown({ ...GOOD, accounts: [troubled] })?.accounts).toEqual([troubled]);
  });

  test("a login-looking field is simply not carried", () => {
    const withLogin = { ...account("work"), token: "sk-ant-oat01-secret", login: { accessToken: "secret" } };
    const read = readAccountsShown({ ...GOOD, accounts: [withLogin], token: "secret" });
    expect(read?.accounts).toEqual([account("work")]);
    expect(JSON.stringify(read)).not.toContain("secret");
  });

  test("leaves out a problem that's empty, and isRefused that isn't true", () => {
    expect(readAccountsShown({ ...GOOD, accounts: [account("work", { problem: "", isRefused: "yes" })] })?.accounts).toEqual([account("work")]);
  });

  test.each([
    ["not an object", "accounts"],
    ["no account list", { ...GOOD, accounts: null }],
    ["an account name that isn't an identifier", { ...GOOD, accounts: [account("Joe's work")] }],
    ["an account name that's a path", { ...GOOD, accounts: [account("../x")] }],
    ["an account that isn't an object", { ...GOOD, accounts: ["work"] }],
    ["limits that aren't a list", { ...GOOD, accounts: [account("work", { limits: "full" })] }],
    ["a limit with no name", { ...GOOD, accounts: [account("work", { limits: [limit("")] })] }],
    ["a limit with a percent below 0", { ...GOOD, accounts: [account("work", { limits: [limit("weekly", -1)] })] }],
    ["a limit with a percent past 1000", { ...GOOD, accounts: [account("work", { limits: [limit("weekly", 1001)] })] }],
    ["a limit with a percent that isn't a number", { ...GOOD, accounts: [account("work", { limits: [limit("weekly", Number.NaN)] })] }],
    ["a limit with a text reset time", { ...GOOD, accounts: [account("work", { limits: [{ name: "weekly", percent: 1, resetsAtMs: "soon" }] })] }],
    ["a text read time", { ...GOOD, accounts: [account("work", { readAtMs: "now" })] }],
    ["a current account that isn't an identifier", { ...GOOD, current: "a b" }],
    ["no current field", { accounts: GOOD.accounts, reason: "held", rules: null }],
    ["an empty reason", { ...GOOD, reason: "" }],
    ["a reason too long", { ...GOOD, reason: "x".repeat(LIMITS.maxNameTextLength + 1) }],
    ["rules that aren't an object", { ...GOOD, rules: "switch" }],
    ["rules missing", { accounts: GOOD.accounts, current: "work", reason: "held" }],
    ["rules ordering an odd name", { ...GOOD, rules: { ...RULES, order: ["a b"] } }],
    ["rules moving at a bad percent", { ...GOOD, rules: { ...RULES, moveAt: { weekly: -5 } } }],
    ["rules with notify only not a boolean", { ...GOOD, rules: { ...RULES, isNotifyOnly: "no" } }],
    ["rules with moves back missing", { ...GOOD, rules: { order: [], moveAt: {}, isNotifyOnly: false } }],
  ])("turns down %s", (_name, value) => {
    expect(readAccountsShown(value)).toBeNull();
  });
});

describe("limits: exactly at the cap is kept, one past is turned down", () => {
  const names = (count: number) => Array.from({ length: count }, (_, index) => `account-${index}`);
  const limits = (count: number) => Array.from({ length: count }, (_, index) => limit(`limit-${index}`));
  const moveAt = (count: number) => Object.fromEntries(names(count).map((name) => [name, 90]));

  test("accounts per machine", () => {
    expect(readAccountsShown({ ...GOOD, accounts: names(LIMITS.maxAccounts).map((name) => account(name)) })?.accounts.length).toBe(LIMITS.maxAccounts);
    expect(readAccountsShown({ ...GOOD, accounts: names(LIMITS.maxAccounts + 1).map((name) => account(name)) })).toBeNull();
  });

  test("usage limits per account", () => {
    expect(readAccountsShown({ ...GOOD, accounts: [account("work", { limits: limits(LIMITS.maxAccountLimits) })] })?.accounts[0]?.limits.length).toBe(LIMITS.maxAccountLimits);
    expect(readAccountsShown({ ...GOOD, accounts: [account("work", { limits: limits(LIMITS.maxAccountLimits + 1) })] })).toBeNull();
  });

  test("accounts in the rules' order, and limits they move at", () => {
    expect(readAccountsShown({ ...GOOD, rules: { ...RULES, order: names(LIMITS.maxAccounts) } })?.rules?.order.length).toBe(LIMITS.maxAccounts);
    expect(readAccountsShown({ ...GOOD, rules: { ...RULES, order: names(LIMITS.maxAccounts + 1) } })).toBeNull();
    expect(readAccountsShown({ ...GOOD, rules: { ...RULES, moveAt: moveAt(LIMITS.maxAccountLimits) } })).not.toBeNull();
    expect(readAccountsShown({ ...GOOD, rules: { ...RULES, moveAt: moveAt(LIMITS.maxAccountLimits + 1) } })).toBeNull();
  });

  test("a read problem too long is left out", () => {
    const longProblem = "x".repeat(LIMITS.maxIdTextLength + 1);
    expect(readAccountsShown({ ...GOOD, accounts: [account("work", { problem: longProblem })] })?.accounts).toEqual([account("work")]);
  });
});
