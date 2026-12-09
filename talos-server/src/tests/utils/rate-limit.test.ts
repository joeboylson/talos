import { expect, test } from "bun:test";
import { allowAttempt, forgetQuietKeys, readClientAddress, toRateLimitAddress } from "../../utils/rate-limit";

// The clock can jump back (NTP, a person changing it): an attempt from
// "after now" mustn't hold for the whole jump.
const HOUR_MS = 3_600_000;

test("attempts from before a clock jump back don't count against new ones", () => {
  const atNow = Date.now();
  const full = Array.from({ length: 10 }, () => atNow);
  expect(allowAttempt(full, atNow, { windowMs: 600_000, maxAttempts: 10 }).isAllowed).toBe(false);
  expect(allowAttempt(full, atNow - HOUR_MS, { windowMs: 600_000, maxAttempts: 10 }).isAllowed).toBe(true);
});

test("an address whose last attempt has left the window is forgotten; a recent one is kept", () => {
  const windowMs = 600_000;
  const atNow = Date.now();
  const timesByAddress = new Map([
    ["old", [atNow - windowMs - 2, atNow - windowMs]],
    ["recent", [atNow - windowMs, atNow - 1]],
  ]);
  forgetQuietKeys(timesByAddress, atNow, windowMs);
  expect([...timesByAddress.keys()]).toEqual(["recent"]);
});

test.each([
  ["IPv4 stays as it is", "203.0.113.7", "203.0.113.7"],
  ["IPv4 written as IPv6 stays as it is", "::ffff:203.0.113.7", "::ffff:203.0.113.7"],
  ["a full IPv6 address counts as its /64", "2001:0db8:0000:0001:aaaa:bbbb:cccc:dddd", "2001:db8:0:1::/64"],
  ["a short IPv6 address too", "2001:db8:0:1::5", "2001:db8:0:1::/64"],
  ["upper case and a zone", "2001:DB8:0:1::5%eth0", "2001:db8:0:1::/64"],
  ["a gap in the first half", "2001:db8::1", "2001:db8:0:0::/64"],
  ["loopback", "::1", "0:0:0:0::/64"],
  ["an IPv4 tail", "64:ff9b::192.0.2.1", "64:ff9b:0:0::/64"],
  ["not an address", "unknown", "unknown"],
  ["two gaps isn't an address", "1::2::3", "1::2::3"],
  ["bad groups aren't an address", "2001:zz::1", "2001:zz::1"],
])("toRateLimitAddress: %s", (_label, address, expected) => {
  expect(toRateLimitAddress(address)).toBe(expected);
});

test("two addresses in one IPv6 /64 count as one for the limits", () => {
  expect(readClientAddress("2001:db8:0:1::aaaa", undefined)).toBe(readClientAddress(null, "2001:db8:0:1:ffff:1:2:3"));
  expect(readClientAddress("2001:db8:0:2::aaaa", undefined)).not.toBe(readClientAddress("2001:db8:0:1::aaaa", undefined));
});
