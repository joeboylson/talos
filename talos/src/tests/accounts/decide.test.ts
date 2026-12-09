import { describe, expect, test } from "bun:test";
import { readAccountsShown } from "talos-shared";
import { rulesFromFlags, withAccount, withoutAccount } from "../../accounts/accounts-commands";
import { accountForNewSession, accountsDue, chooseMachineAccount, combineUsage, decideAccounts, readAgo, toAccountsShown, usageFromSession } from "../../accounts/decide";
import { USAGE_FRESH_MS } from "../../accounts/constants";
import { NO_STATE, readSavedAccounts, type SavedAccounts, type SwitchRules } from "../../accounts/store";
import { parseCommand } from "../../commands";
import type { UsageCheck } from "../../talos-accounts";

const NOW = Date.UTC(2026, 11, 9, 12);
const HOUR = 3_600_000;
const HOME = { name: "home", token: "dummy-login-home", savedAtMs: 1 };
const WORK = { name: "work", token: "dummy-login-work", savedAtMs: 2 };
const AUTO: SwitchRules = { kind: "switch", order: ["home", "work"], moveAt: { weekly: 99, "five-hour": 99 }, onLimit: "move", moveBack: true };
const SAVED: SavedAccounts = { accounts: [HOME, WORK], auto: AUTO, held: null };
const usedAt = (percent: number, resetsAtMs: number | null = NOW + HOUR) => ({ readAtMs: NOW, limits: { weekly: { percent, resetsAtMs }, "five-hour": { percent: 5, resetsAtMs } } });
const CHECK: UsageCheck = { usage: { home: usedAt(10), work: usedAt(10) }, problems: {}, refused: [] };
const FULL_HOME: UsageCheck = { ...CHECK, usage: { ...CHECK.usage, home: usedAt(99.5) } };
const BEFORE = { current: "home", hits: [], refused: [] };

const decide = (overrides: Partial<Parameters<typeof decideAccounts>[0]> = {}) =>
  decideAccounts({ saved: SAVED, check: CHECK, before: BEFORE, liveSessionIds: ["s1", "s2"], sessionAccounts: { s1: "home", s2: "home" }, nowMs: NOW, ...overrides });

describe("the watcher's decision", () => {
  test("nothing changes while the current account has room", () => {
    expect(decide()).toEqual({ current: "home", reason: "has-room", hits: [], restart: [], notices: [] });
  });

  test("a limit reached moves every session to the next account, said once", () => {
    const moved = decide({ check: FULL_HOME });
    expect(moved).toMatchObject({ current: "work", reason: "moved", restart: ["s1", "s2"] });
    expect(moved.notices).toEqual(["sessions move from home to work; 2 session(s) restart on it between turns", "home reached its weekly limit (100%, resets in 1h)"]);
    const next = decide({ check: FULL_HOME, before: { current: "work", hits: moved.hits, refused: [] }, sessionAccounts: { s1: "work", s2: "work" } });
    expect(next).toMatchObject({ current: "work", restart: [], notices: [] });
  });

  test("it moves back once the earlier account resets", () => {
    const back = decide({ before: { current: "work", hits: [], refused: [] }, sessionAccounts: { s1: "work", s2: "home" } });
    expect(back).toMatchObject({ current: "home", reason: "moved-back", restart: ["s1"] });
    expect(back.notices[0]).toStartWith("sessions move back to home: its limits have room again");
  });

  test("notify-only says a limit was reached and moves nothing", () => {
    const notifying = decide({ saved: { ...SAVED, auto: { ...AUTO, onLimit: "notify" } }, check: FULL_HOME });
    expect(notifying).toMatchObject({ current: "home", reason: "notify-only", restart: [] });
    expect(notifying.notices).toEqual(["home reached its weekly limit (100%, resets in 1h)"]);
  });

  test("a held account wins over switching, until resumed", () => {
    expect(decide({ saved: { ...SAVED, held: "work" } })).toMatchObject({ current: "work", reason: "held", restart: ["s1", "s2"] });
    expect(decide({ saved: { ...SAVED, held: "work" }, check: FULL_HOME }).hits).toHaveLength(1);
  });

  test("a refused login is left out, and said once", () => {
    const refused = decide({ check: { ...CHECK, refused: ["home"] } });
    expect(refused).toMatchObject({ current: "work", reason: "first-with-room" });
    expect(refused.notices).toContain("home's login was refused; run talos accounts add home");
    const allRefused = decide({ check: { ...CHECK, refused: ["home", "work"] } });
    expect(allRefused).toMatchObject({ current: null, restart: [] });
    expect(allRefused.notices[0]).toBe("no account can be used; new sessions use this machine's own Claude login");
  });

  test("sessions on no account, or on a removed one, move to the current one", () => {
    expect(decide({ sessionAccounts: { s1: "gone" } }).restart).toEqual(["s1", "s2"]);
  });

  test("with switching off it stays where it is, starting on the first account", () => {
    const off = { ...SAVED, auto: null };
    expect(chooseMachineAccount(off, FULL_HOME, "home", NOW)).toEqual({ current: "home", reason: "pinned", hits: [] });
    expect(chooseMachineAccount(off, CHECK, null, NOW)).toEqual({ current: "home", reason: "pinned", hits: [] });
    expect(chooseMachineAccount({ ...off, accounts: [] }, CHECK, null, NOW)).toEqual({ current: null, reason: "no-account", hits: [] });
  });

  test("a new session starts on what talos last chose, or the hold made since", () => {
    expect(accountForNewSession(SAVED, { ...NO_STATE, current: "work" }, NOW)).toBe("work");
    expect(accountForNewSession(SAVED, NO_STATE, NOW)).toBe("home");
    expect(accountForNewSession({ ...SAVED, held: "work" }, { ...NO_STATE, current: "home" }, NOW)).toBe("work");
  });

  test("what's shown has every account's limits and no login, in talos-shared's shape", () => {
    const shown = toAccountsShown(SAVED, { ...FULL_HOME, problems: { work: "the usage check answered 500" } }, { current: "work", reason: "moved" }, NOW);
    expect(readAccountsShown(JSON.parse(JSON.stringify(shown)))).toEqual(shown);
    expect(shown.accounts[1]).toMatchObject({ name: "work", problem: "the usage check answered 500" });
    expect(shown.rules).toEqual({ order: ["home", "work"], moveAt: AUTO.moveAt, isNotifyOnly: false, isMovingBack: true });
    expect(JSON.stringify(shown)).not.toContain("dummy-login");
  });
});

describe("switching's rules from the flags", () => {
  test("start as janus's: every account in order, 99% of both limits, move and move back", () => {
    expect(rulesFromFlags(null, ["home", "work"], {})).toEqual({ rules: { ...AUTO, moveAt: { weekly: 99, "five-hour": 99 } } });
  });

  test("change only what's given", () => {
    const read = rulesFromFlags(AUTO, ["home", "work"], { order: "work,home", fiveHour: "off", weekly: "95%", notifyOnly: "on", moveBack: "off" });
    expect(read).toEqual({ rules: { kind: "switch", order: ["work", "home"], moveAt: { weekly: 95 }, onLimit: "notify", moveBack: false } });
  });

  test("refuse what can't work", () => {
    expect(rulesFromFlags(AUTO, ["home", "work"], { order: "home,play" })).toMatchObject({ problems: [expect.stringContaining("no account called play")] });
    expect(rulesFromFlags(AUTO, ["home", "work"], { weekly: "off", fiveHour: "off" })).toMatchObject({ problems: [expect.stringContaining("moveAt")] });
    expect(rulesFromFlags(AUTO, ["home", "work"], { weekly: "150" })).toHaveProperty("problems");
    expect(rulesFromFlags(AUTO, ["home", "work"], { weekly: "lots" })).toHaveProperty("problems");
    expect(() => rulesFromFlags(AUTO, ["home", "work"], { moveBack: "yes" })).toThrow("--move-back is on or off");
  });
});

describe("saved accounts", () => {
  test("adding one again replaces its login; a new one joins switching's order", () => {
    const play = withAccount(SAVED, "play", "dummy-login-play", 3);
    expect(play.auto?.order).toEqual(["home", "work", "play"]);
    expect(withAccount(SAVED, "home", "dummy-login-new", 3).accounts).toEqual([{ name: "home", token: "dummy-login-new", savedAtMs: 3 }, WORK]);
  });

  test("removing one takes it out of the order and the hold; switching ends with the order", () => {
    expect(withoutAccount({ ...SAVED, held: "work" }, "work")).toEqual({ accounts: [HOME], auto: { ...AUTO, order: ["home"] }, held: null });
    expect(withoutAccount({ ...SAVED, auto: { ...AUTO, order: ["work"] } }, "work").auto).toBeNull();
  });

  test("a file that isn't the shape is refused", () => {
    expect(readSavedAccounts(JSON.parse(JSON.stringify(SAVED)))).toEqual(SAVED);
    expect(readSavedAccounts({ ...SAVED, accounts: [{ name: "Bad Name", token: "x", savedAtMs: 1 }] })).toBeNull();
    expect(readSavedAccounts({ ...SAVED, auto: { ...AUTO, moveAt: { monthly: 50 } } })).toBeNull();
    expect(readSavedAccounts({ ...SAVED, held: 3 })).toBeNull();
  });
});

describe("accounts commands", () => {
  test("parse", () => {
    expect(parseCommand(["accounts"])).toEqual({ name: "accounts-list" });
    expect(parseCommand(["accounts", "add", "work"])).toEqual({ name: "accounts-add", account: "work" });
    expect(parseCommand(["accounts", "remove", "work"])).toEqual({ name: "accounts-remove", account: "work" });
    expect(parseCommand(["accounts", "auto", "on"])).toEqual({ name: "accounts-auto", isOn: true });
    expect(parseCommand(["accounts", "auto", "off"])).toEqual({ name: "accounts-auto", isOn: false });
    expect(parseCommand(["accounts", "use", "work"])).toEqual({ name: "accounts-use", account: "work" });
    expect(parseCommand(["accounts", "resume"])).toEqual({ name: "accounts-resume" });
    expect(parseCommand(["accounts", "auto", "maybe"]).name).toBe("unknown");
    expect(parseCommand(["accounts", "add"]).name).toBe("unknown");
    expect(parseCommand(["accounts", "add", "work", "now"]).name).toBe("unknown");
  });
});

describe("where usage comes from", () => {
  const readAt = (readAtMs: number) => ({ ...usedAt(10), readAtMs });

  test("a session's report is put under talos-accounts' limit names, unknown windows left out", () => {
    const limits = { five_hour: { percent: 15, resetsAtMs: NOW + HOUR }, seven_day: { percent: 73, resetsAtMs: null }, seven_day_opus: { percent: 1, resetsAtMs: null } };
    expect(usageFromSession(limits, NOW)).toEqual({ readAtMs: NOW, limits: { "five-hour": { percent: 15, resetsAtMs: NOW + HOUR }, weekly: { percent: 73, resetsAtMs: null } } });
    expect(usageFromSession({ other: { percent: 1, resetsAtMs: null } }, NOW)).toBeNull();
  });

  test("a small check is due only for usage unknown or stale, and not tried within the same time", () => {
    const known = { home: readAt(NOW - USAGE_FRESH_MS + 1), work: readAt(NOW - USAGE_FRESH_MS) };
    expect(accountsDue(["home", "work", "play"], known, {}, NOW)).toEqual(["work", "play"]);
    expect(accountsDue(["home", "work", "play"], known, { play: NOW - 60_000 }, NOW)).toEqual(["work"]);
    expect(accountsDue(["play"], {}, { play: NOW - USAGE_FRESH_MS }, NOW)).toEqual(["play"]);
  });

  test("checked accounts take the check's result; the rest keep the newest known, and a session's report clears a refusal", () => {
    const before: UsageCheck = { usage: { home: readAt(NOW - HOUR), work: readAt(NOW - HOUR), gone: readAt(NOW) }, problems: { home: "old", work: "old" }, refused: ["home", "work"] };
    const reported = { home: readAt(NOW) };
    const fresh: UsageCheck = { usage: { play: readAt(NOW) }, problems: { play: "slow" }, refused: [] };
    expect(combineUsage({ names: ["home", "work", "play"], before, reported, checked: ["play"], fresh })).toEqual({
      usage: { home: readAt(NOW), work: readAt(NOW - HOUR), play: readAt(NOW) },
      problems: { work: "old", play: "slow" },
      refused: ["work"],
    });
  });

  test("how old a read is", () => {
    expect(readAgo(NOW - 5 * 60_000, NOW)).toBe("5m ago");
    expect(readAgo(null, NOW)).toBeNull();
  });
});
