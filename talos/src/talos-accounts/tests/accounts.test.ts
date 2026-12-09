import { describe, expect, test } from "bun:test";
import {
  CLAUDE_LIMITS,
  CLAUDE_TOKEN_ENV,
  CLAUDE_USAGE_URL,
  checkUsage,
  chooseAccount,
  claudeCodeUsageReader,
  claudeUsageReader,
  limitsHit,
  LoginRefused,
  newHits,
  readClaudeCodeRateLimit,
  readClaudeUsageAnswer,
  readRules,
  startSettings,
  windowAt,
  type Rules,
  type Usage,
} from "../index";

const HOUR_MS = 3_600_000;
const NOW = Date.parse("2026-12-01T12:00:00Z");
const usage = (fiveHour: number, weekly: number, resetsAtMs: number | null = NOW + HOUR_MS): Usage => ({
  readAtMs: NOW,
  limits: { "five-hour": { percent: fiveHour, resetsAtMs }, weekly: { percent: weekly, resetsAtMs: NOW + 72 * HOUR_MS } },
});
const SWITCH: Rules = { kind: "switch", order: ["home", "work"], moveAt: { "five-hour": 90, weekly: 95 }, onLimit: "move", moveBack: true };
const ACCOUNTS = ["home", "work"];
const LIMITS = Object.values(CLAUDE_LIMITS);
const choose = (usageByAccount: Record<string, Usage>, current: string | null, rules: Rules = SWITCH, nowMs = NOW) =>
  chooseAccount({ accounts: ACCOUNTS, rules, usage: usageByAccount, current, nowMs });

describe("limits", () => {
  test("a limit whose reset time has passed is empty again", () => {
    expect(windowAt({ percent: 97, resetsAtMs: NOW }, NOW)).toEqual({ percent: 0, resetsAtMs: null });
    expect(windowAt({ percent: 97, resetsAtMs: NOW + 1 }, NOW)).toEqual({ percent: 97, resetsAtMs: NOW + 1 });
    expect(windowAt({ percent: 97, resetsAtMs: null }, NOW)).toEqual({ percent: 97, resetsAtMs: null });
  });

  test("a limit counts as reached at its percent, and only the limits the rules name count", () => {
    expect(limitsHit("home", usage(90, 10), { "five-hour": 90 }, NOW)).toEqual([{ account: "home", limit: "five-hour", percent: 90, resetsAtMs: NOW + HOUR_MS }]);
    expect(limitsHit("home", usage(89.9, 99), { "five-hour": 90 }, NOW)).toEqual([]);
    expect(limitsHit("home", undefined, { "five-hour": 90 }, NOW)).toEqual([]);
  });
});

describe("choosing an account", () => {
  test("a worker about to start gets the first account with room", () => {
    expect(choose({ home: usage(10, 10), work: usage(0, 0) }, null)).toMatchObject({ account: "home", reason: "first-with-room" });
    expect(choose({ home: usage(95, 10), work: usage(0, 0) }, null)).toMatchObject({ account: "work", reason: "first-with-room" });
  });

  test("an account never read counts as having room", () => {
    expect(choose({}, null)).toMatchObject({ account: "home", reason: "first-with-room", hits: [] });
  });

  test("it stays while the account has room, and moves at the limit", () => {
    expect(choose({ home: usage(80, 10), work: usage(0, 0) }, "home")).toMatchObject({ account: "home", reason: "has-room" });
    const moved = choose({ home: usage(80, 96), work: usage(0, 0) }, "home");
    expect(moved).toMatchObject({ account: "work", reason: "moved" });
    expect(moved.hits).toEqual([{ account: "home", limit: "weekly", percent: 96, resetsAtMs: NOW + 72 * HOUR_MS }]);
  });

  test("it moves back once the earlier account's limit resets, unless moveBack is off", () => {
    const afterReset = { home: usage(92, 10, NOW + HOUR_MS), work: usage(5, 5) };
    expect(choose(afterReset, "work")).toMatchObject({ account: "work", reason: "has-room" });
    expect(choose(afterReset, "work", SWITCH, NOW + HOUR_MS)).toMatchObject({ account: "home", reason: "moved-back" });
    expect(choose(afterReset, "work", { ...SWITCH, moveBack: false }, NOW + HOUR_MS)).toMatchObject({ account: "work", reason: "has-room" });
  });

  test("notify only reports the limit and never moves", () => {
    const notify: Rules = { ...SWITCH, onLimit: "notify" };
    const choice = choose({ home: usage(99, 10), work: usage(0, 0) }, "home", notify);
    expect(choice).toMatchObject({ account: "home", reason: "notify-only" });
    expect(choice.hits.map(({ account }) => account)).toEqual(["home"]);
  });

  test("with every account at a limit it stays, or a new worker gets the one that frees up first", () => {
    const full = { home: usage(95, 10, NOW + 3 * HOUR_MS), work: usage(95, 10, NOW + HOUR_MS) };
    expect(choose(full, "home")).toMatchObject({ account: "home", reason: "all-at-limit" });
    expect(choose(full, null)).toMatchObject({ account: "work", reason: "all-at-limit" });
  });

  test("a pinned worker stays on its account whatever its usage", () => {
    expect(choose({ work: usage(100, 100) }, "home", { kind: "pin", account: "work" })).toEqual({ account: "work", reason: "pinned", hits: [] });
  });

  test("accounts that aren't saved are left out, and with none there is no account", () => {
    expect(choose({}, null, { kind: "pin", account: "gone" })).toEqual({ account: null, reason: "no-account", hits: [] });
    expect(choose({}, null, { ...SWITCH, order: ["gone", "work"] })).toMatchObject({ account: "work" });
    expect(choose({}, null, { ...SWITCH, order: ["gone"] })).toMatchObject({ account: null, reason: "no-account" });
  });

  test("newHits gives only the limits reached since the last choice", () => {
    const before = choose({ home: usage(95, 10), work: usage(0, 0) }, "home").hits;
    const after = choose({ home: usage(97, 96), work: usage(0, 0) }, "home").hits;
    expect(newHits(before, after).map(({ limit }) => limit)).toEqual(["weekly"]);
    expect(newHits(after, after)).toEqual([]);
  });
});

describe("reading rules", () => {
  test("reads a pin and a switch", () => {
    expect(readRules({ kind: "pin", account: "work" }, LIMITS)).toEqual({ rules: { kind: "pin", account: "work" } });
    expect(readRules({ ...SWITCH, extra: 1 }, LIMITS)).toEqual({ rules: SWITCH });
  });

  test("says what to fix", () => {
    expect(readRules(null, LIMITS)).toEqual({ problems: ["rules: an object"] });
    expect(readRules({ kind: "pin" }, LIMITS)).toEqual({ problems: ["account: the name to pin to"] });
    expect(readRules({ kind: "switch", order: ["a", "a"], moveAt: { weekly: 120 }, onLimit: "later" }, LIMITS)).toEqual({
      problems: [
        "order: one or more account names, none twice",
        "moveAt: a percent (above 0, at most 100) for one or more limits",
        `onLimit: "move" or "notify"`,
        "moveBack: true or false",
      ],
    });
    expect(readRules({ ...SWITCH, moveAt: { five_hour: 90 } }, LIMITS)).toEqual({ problems: ["moveAt: no limit called five_hour (known: five-hour, weekly)"] });
  });
});

describe("reading usage", () => {
  const TOKEN = "dummy-login-home";
  const accounts = [{ name: "home", token: TOKEN }, { name: "work", token: "dummy-login-work" }];

  test("reads Claude's answer, leaving out a limit it can't read", () => {
    const answer = { five_hour: { utilization: 42.5, resets_at: "2026-12-01T13:00:00+00:00" }, seven_day: { utilization: "lots" }, seven_day_opus: null };
    expect(readClaudeUsageAnswer(answer, NOW)).toEqual({ readAtMs: NOW, limits: { "five-hour": { percent: 42.5, resetsAtMs: NOW + HOUR_MS } } });
    expect(readClaudeUsageAnswer({ seven_day: { utilization: 3, resets_at: null } }, NOW)?.limits).toEqual({ weekly: { percent: 3, resetsAtMs: null } });
    expect(readClaudeUsageAnswer("nope", NOW)).toBeNull();
    expect(readClaudeUsageAnswer({}, NOW)).toBeNull();
    expect(readClaudeUsageAnswer({ error: { type: "rate_limit" } }, NOW)).toBeNull();
    expect(readClaudeUsageAnswer({ fiveHour: { utilization: 100 } }, NOW)).toBeNull();
  });

  test("the Claude reader asks the usage endpoint with the account's login", async () => {
    const asked: { url: string; headers: RequestInit["headers"] }[] = [];
    const reader = claudeUsageReader({
      fetch: async (url, init) => (asked.push({ url, headers: init.headers }), Response.json({ five_hour: { utilization: 7, resets_at: null } })),
      now: () => NOW,
    });
    expect(await reader(accounts[0]!)).toEqual({ readAtMs: NOW, limits: { "five-hour": { percent: 7, resetsAtMs: null } } });
    expect(asked).toEqual([{ url: CLAUDE_USAGE_URL, headers: { Authorization: `Bearer ${TOKEN}`, "anthropic-beta": "oauth-2025-04-20" } }]);
  });

  test("the Claude reader fails on a refusal or an unreadable answer", async () => {
    const refused = claudeUsageReader({ fetch: async () => new Response("no", { status: 401 }) });
    await expect(refused(accounts[0]!)).rejects.toBeInstanceOf(LoginRefused);
    const garbled = claudeUsageReader({ fetch: async () => new Response("<html>") });
    await expect(garbled(accounts[0]!)).rejects.toThrow("couldn't read");
    const empty = claudeUsageReader({ fetch: async () => Response.json({ error: "busy" }) });
    await expect(empty(accounts[0]!)).rejects.toThrow("couldn't read");
  });

  // As Claude Code 2.1.330 writes it, with a setup-token login.
  const RESETS_AT_S = 1796855400;
  const rateLimitEvent = (fiveHour: unknown, sevenDay: unknown) => ({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      resetsAt: RESETS_AT_S,
      rateLimitType: "five_hour",
      unifiedWindows: { five_hour: fiveHour, seven_day: sevenDay, seven_day_opus: { utilization: 0.5, resetsAt: RESETS_AT_S } },
    },
    uuid: "u",
    session_id: "s",
  });

  test("reads the usage Claude Code reports, leaving out windows it can't read or doesn't know", () => {
    const event = rateLimitEvent({ utilization: 0.15, resetsAt: RESETS_AT_S, status: "allowed" }, { utilization: 0.73, resetsAt: 1796922000 });
    expect(readClaudeCodeRateLimit(event, NOW)).toEqual({
      readAtMs: NOW,
      limits: { "five-hour": { percent: 15, resetsAtMs: RESETS_AT_S * 1000 }, weekly: { percent: 73, resetsAtMs: 1796922000 * 1000 } },
    });
    expect(readClaudeCodeRateLimit(rateLimitEvent({ utilization: "lots" }, { utilization: 0 }), NOW)?.limits).toEqual({ weekly: { percent: 0, resetsAtMs: null } });
    expect(readClaudeCodeRateLimit(rateLimitEvent(null, null), NOW)).toBeNull();
    expect(readClaudeCodeRateLimit({ type: "rate_limit_event", rate_limit_info: { status: "allowed" } }, NOW)).toBeNull();
    expect(readClaudeCodeRateLimit({ type: "result", unifiedWindows: {} }, NOW)).toBeNull();
    expect(readClaudeCodeRateLimit("nope", NOW)).toBeNull();
  });

  test("the Claude Code reader runs Claude Code on the account's login and takes the last usage it reports", async () => {
    const envs: Record<string, string>[] = [];
    const reader = claudeCodeUsageReader({
      run: async (env) => (
        envs.push(env),
        [
          JSON.stringify({ type: "system", subtype: "init", apiKeySource: "none" }),
          JSON.stringify(rateLimitEvent({ utilization: 0.1, resetsAt: RESETS_AT_S }, null)),
          "not json",
          JSON.stringify(rateLimitEvent({ utilization: 0.2, resetsAt: RESETS_AT_S }, null)),
          JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "ok" }),
        ]
      ),
      now: () => NOW,
    });
    expect(await reader(accounts[0]!)).toEqual({ readAtMs: NOW, limits: { "five-hour": { percent: 20, resetsAtMs: RESETS_AT_S * 1000 } } });
    expect(envs).toEqual([{ [CLAUDE_TOKEN_ENV]: TOKEN }]);
  });

  test("the Claude Code reader tells a refused login from other failures", async () => {
    // Made up in the shape of Claude Code's result for a bad login.
    const refusedLine = JSON.stringify({ type: "result", subtype: "success", is_error: true, result: 'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"Invalid bearer token"}}' });
    await expect(claudeCodeUsageReader({ run: async () => [refusedLine] })(accounts[0]!)).rejects.toBeInstanceOf(LoginRefused);
    const overloaded = JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "API Error: 529 overloaded" });
    const busy = claudeCodeUsageReader({ run: async () => [overloaded] })(accounts[0]!);
    await expect(busy).rejects.toThrow("reported no usage");
    await expect(busy).rejects.not.toBeInstanceOf(LoginRefused);
    await expect(claudeCodeUsageReader({ run: async () => [] })(accounts[0]!)).rejects.toThrow("reported no usage");
    await expect(claudeCodeUsageReader({ run: async () => Promise.reject(new Error("timed out")) })(accounts[0]!)).rejects.toThrow("timed out");
  });

  test("a failed read keeps the last known usage, and its problem never shows a login", async () => {
    const lastKnown = { home: usage(50, 50) };
    const check = await checkUsage({
      accounts,
      lastKnown,
      readUsage: async ({ name, token }) => {
        if (name === "home") throw new Error(`refused for ${token}`);
        return usage(1, 2);
      },
    });
    expect(check.usage).toEqual({ home: lastKnown.home, work: usage(1, 2) });
    expect(check.problems).toEqual({ home: "refused for [login]" });
  });

  test("an account never read and failing now has no usage, only its problem", async () => {
    const check = await checkUsage({ accounts: accounts.slice(0, 1), readUsage: async () => Promise.reject("offline") });
    expect(check).toEqual({ usage: {}, problems: { home: "offline" }, refused: [] });
  });

  test("a refused login is listed, so a program can leave it out", async () => {
    const check = await checkUsage({ accounts, readUsage: claudeUsageReader({ fetch: async () => new Response("no", { status: 401 }) }) });
    expect(check.refused).toEqual(["home", "work"]);
  });
});

test("the start settings put the account's login in the environment only", () => {
  expect(startSettings({ name: "home", token: "dummy-login-home" })).toEqual({ env: { [CLAUDE_TOKEN_ENV]: "dummy-login-home" } });
});
