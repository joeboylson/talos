import { describe, expect, test } from "bun:test";
import { buildCookie, buildExpiredCookie, cookieName, readCookie } from "../cookies";
import { isSameSecret, signText } from "../secrets";
import { createSessionToken, isClaimStillValid, readSessionClaim } from "../session-token";

const SECRET = "session-secret";
const NOW_MS = 1_000_000;
const LATER_MS = NOW_MS + 60_000;
const ADA = { personId: "person-1", signInId: "github-id:34290408", displayName: "ada" };
const until = (expiresAtMs: number) => ({ expiresAtMs, signOutCount: 0 });
const signedPayload = (payload: unknown) => {
  const payloadText = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${payloadText}.${signText(payloadText, SECRET)}`;
};

describe("session tokens", () => {
  test("reads back the person from a fresh token", () => {
    const sessionToken = createSessionToken(ADA, until(LATER_MS), SECRET);
    expect(readSessionClaim(sessionToken, SECRET, NOW_MS)).toEqual({ ...ADA, expiresAtMs: LATER_MS, signOutCount: 0 });
  });

  test("an older cookie that still carries its issue time is read", () => {
    expect(readSessionClaim(signedPayload({ ...ADA, issuedAtMs: NOW_MS, ...until(LATER_MS) }), SECRET, NOW_MS)).toEqual({ ...ADA, ...until(LATER_MS) });
  });

  test("rejects an expired token", () => {
    expect(readSessionClaim(createSessionToken(ADA, until(NOW_MS), SECRET), SECRET, NOW_MS)).toBeNull();
  });

  test("rejects a token signed with another secret", () => {
    expect(readSessionClaim(createSessionToken(ADA, until(LATER_MS), "other-secret"), SECRET, NOW_MS)).toBeNull();
  });

  test("rejects a token whose person was changed", () => {
    const [, signature] = createSessionToken(ADA, until(LATER_MS), SECRET).split(".");
    const forgedPayload = Buffer.from(JSON.stringify({ ...ADA, ...until(LATER_MS), personId: "someone-else" })).toString("base64url");
    expect(readSessionClaim(`${forgedPayload}.${signature}`, SECRET, NOW_MS)).toBeNull();
  });

  test.each([
    ["no token", null],
    ["empty", ""],
    ["no signature", "abc"],
    ["too many parts", "a.b.c"],
    ["garbage", "!!!.???"],
  ])("rejects %s", (_label, sessionToken) => {
    expect(readSessionClaim(sessionToken, SECRET, NOW_MS)).toBeNull();
  });

  test("rejects a real token with an extra part on the end", () => {
    expect(readSessionClaim(`${createSessionToken(ADA, until(LATER_MS), SECRET)}.extra`, SECRET, NOW_MS)).toBeNull();
  });

  test.each([
    ["the wrong shape", { personId: 5 }],
    ["a login only", { login: "ada", expiresAtMs: LATER_MS }],
    ["no sign-out count", { ...ADA, expiresAtMs: LATER_MS }],
    ["a fractional sign-out count", { ...ADA, ...until(LATER_MS), signOutCount: 0.5 }],
  ])("rejects a correctly signed payload with %s", (_label, payload) => {
    expect(readSessionClaim(signedPayload(payload), SECRET, NOW_MS)).toBeNull();
  });
});

describe("isClaimStillValid", () => {
  const claim = { ...ADA, ...until(LATER_MS) };
  const signIn = { personId: ADA.personId };

  test("a session counts only under its sign-in's current sign-out count", () => {
    const counts = [0, 1, 2, 3, 4, 5];
    counts.forEach((cookieCount) =>
      counts.forEach((storedCount) => {
        const stored = storedCount === 0 ? signIn : { ...signIn, signOutCount: storedCount };
        expect(isClaimStillValid({ ...claim, signOutCount: cookieCount }, stored)).toBe(cookieCount === storedCount);
      }),
    );
  });

  test("a removed sign-in, or one now pointing at someone else, ends the session", () => {
    expect(isClaimStillValid(claim, null)).toBe(false);
    expect(isClaimStillValid(claim, { personId: "someone-else" })).toBe(false);
  });
});

describe("cookies", () => {
  test("buildCookie sets the safe flags", () => {
    expect(buildCookie("site_session", "abc", { maxAgeMs: 90_500, isSecure: false })).toBe(
      "site_session=abc; Path=/; HttpOnly; SameSite=Lax; Max-Age=90",
    );
    expect(buildCookie("site_session", "abc", { maxAgeMs: 1000, isSecure: true })).toEndWith("; Secure");
  });

  test("cookieName uses the __Host- prefix only when secure (blocks sibling cookie tossing)", () => {
    expect(cookieName("site_session", true)).toBe("__Host-site_session");
    expect(buildCookie(cookieName("site_session", true), "x", { maxAgeMs: 1000, isSecure: true })).not.toContain("Domain");
    // __Host- is invalid without Secure, so plain http keeps the bare name.
    expect(cookieName("site_session", false)).toBe("site_session");
  });

  test("buildExpiredCookie clears the value", () => {
    expect(buildExpiredCookie("site_session", false)).toBe("site_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
  });

  test("readCookie finds one cookie among several", () => {
    expect(readCookie("a=1; site_session=abc.def; b=2", "site_session")).toBe("abc.def");
    expect(readCookie("a=1", "site_session")).toBeNull();
    expect(readCookie(null, "site_session")).toBeNull();
  });

  test("isSameSecret", () => {
    expect(isSameSecret("abc", "abc")).toBe(true);
    expect(isSameSecret("abc", "abd")).toBe(false);
    expect(isSameSecret("abc", "abcd")).toBe(false);
    expect(isSameSecret("", "")).toBe(true);
  });
});
