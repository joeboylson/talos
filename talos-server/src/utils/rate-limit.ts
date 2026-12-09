// Whether one more attempt fits in the window, and the attempt times to keep.
// Older times fall out of the window and are dropped, and so do times from
// after now, left by a clock that jumped back.
export const allowAttempt = (
  previousTimesMs: number[],
  nowMs: number,
  { windowMs, maxAttempts }: { windowMs: number; maxAttempts: number },
): { isAllowed: boolean; timesMs: number[] } => {
  const recentTimesMs = previousTimesMs.filter((timeMs) => timeMs > nowMs - windowMs && timeMs <= nowMs);
  const isAllowed = recentTimesMs.length < maxAttempts;
  return { isAllowed, timesMs: isAllowed ? [...recentTimesMs, nowMs] : recentTimesMs };
};

// Forgets each key whose newest attempt has left the window, so a flood of
// distinct keys (addresses) can't grow the map for good.
export const forgetQuietKeys = (timesByKey: Map<string, number[]>, nowMs: number, windowMs: number): void =>
  [...timesByKey]
    .filter(([, timesMs]) => (timesMs.at(-1) ?? -Infinity) <= nowMs - windowMs)
    .forEach(([key]) => timesByKey.delete(key));

const IPV6_GROUP_COUNT = 8;
const IPV6_PREFIX_GROUP_COUNT = 4;
const IPV4_MAPPED_PATTERN = /^::ffff:\d{1,3}(\.\d{1,3}){3}$/i;
const IPV6_GROUP_PATTERN = /^[0-9a-f]{1,4}$/;

// One home or server gets a whole IPv6 /64, so a per-address limit on the
// full address would let one of them fill a queue. An IPv6 address counts as
// its /64 ("2001:db8:0:1::/64"); IPv4, IPv4 written as IPv6 (::ffff:1.2.3.4)
// and anything that isn't an address stay as they are.
export const toRateLimitAddress = (address: string): string => {
  if (!address.includes(":") || IPV4_MAPPED_PATTERN.test(address)) return address;
  const halves = address.split("%")[0]!.toLowerCase().split("::");
  if (halves.length > 2) return address;
  // A dotted IPv4 tail fills the last two groups, past the /64 either way.
  const groupsOf = (half: string | undefined) => (half ? half.split(":").flatMap((group) => (group.includes(".") ? ["0", "0"] : [group])) : []);
  const [head, tail] = [groupsOf(halves[0]), groupsOf(halves[1])];
  const zeros = halves.length === 2 ? Array.from({ length: IPV6_GROUP_COUNT - head.length - tail.length }, () => "0") : [];
  const groups = [...head, ...zeros, ...tail];
  const isWellFormed = groups.length === IPV6_GROUP_COUNT && groups.every((group) => IPV6_GROUP_PATTERN.test(group));
  if (!isWellFormed) return address;
  const prefix = groups.slice(0, IPV6_PREFIX_GROUP_COUNT).map((group) => parseInt(group, 16).toString(16));
  return `${prefix.join(":")}::/64`;
};

// The address a request came from, as rate limits count it (see
// toRateLimitAddress). Behind AWS's load balancer every request arrives from
// the balancer, which adds the real address to the end of X-Forwarded-For;
// anything earlier in that header the caller could have written themselves,
// so only the last entry counts.
export const readClientAddress = (forwardedFor: string | null, directAddress: string | undefined): string =>
  toRateLimitAddress(forwardedFor?.split(",").at(-1)?.trim() || directAddress || "unknown");
