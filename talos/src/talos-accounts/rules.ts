import { MAX_PERCENT } from "./constants";

// pin: always this account. switch: the first account in order with room;
// moveAt is the percent of each limit that counts as reached. onLimit
// "notify" only reports a reached limit and never moves. moveBack goes back to
// an earlier account as soon as it has room again (its limit reset).
export type Rules =
  | { kind: "pin"; account: string }
  | { kind: "switch"; order: readonly string[]; moveAt: Readonly<Record<string, number>>; onLimit: "move" | "notify"; moveBack: boolean };

export type RulesRead = { rules: Rules } | { problems: string[] };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isName = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
const isPercent = (value: unknown): value is number => typeof value === "number" && value > 0 && value <= MAX_PERCENT;

const switchProblems = (value: Record<string, unknown>, limitNames: readonly string[]): string[] => {
  const { order, moveAt, onLimit, moveBack } = value;
  const isOrder = Array.isArray(order) && order.length > 0 && order.every(isName) && new Set(order).size === order.length;
  const isMoveAt = isObject(moveAt) && Object.keys(moveAt).length > 0 && Object.values(moveAt).every(isPercent);
  const unknownLimits = isObject(moveAt) ? Object.keys(moveAt).filter((name) => !limitNames.includes(name)) : [];
  return [
    ...(isOrder ? [] : ["order: one or more account names, none twice"]),
    ...(isMoveAt ? [] : [`moveAt: a percent (above 0, at most ${MAX_PERCENT}) for one or more limits`]),
    ...(unknownLimits.length === 0 ? [] : [`moveAt: no limit called ${unknownLimits.join(", ")} (known: ${limitNames.join(", ")})`]),
    ...(onLimit === "move" || onLimit === "notify" ? [] : [`onLimit: "move" or "notify"`]),
    ...(typeof moveBack === "boolean" ? [] : ["moveBack: true or false"]),
  ];
};

// Rules from a file or a request, or what to fix. limitNames: the limits the
// program's usage reader reports (CLAUDE_LIMITS for Claude), so a misspelled
// one is refused instead of never triggering.
export const readRules = (value: unknown, limitNames: readonly string[]): RulesRead => {
  if (!isObject(value)) return { problems: ["rules: an object"] };
  if (value.kind === "pin") {
    return isName(value.account) ? { rules: { kind: "pin", account: value.account } } : { problems: ["account: the name to pin to"] };
  }
  if (value.kind !== "switch") return { problems: [`kind: "pin" or "switch"`] };
  const problems = switchProblems(value, limitNames);
  if (problems.length > 0) return { problems };
  const { order, moveAt, onLimit, moveBack } = value as { order: string[]; moveAt: Record<string, number>; onLimit: "move" | "notify"; moveBack: boolean };
  return { rules: { kind: "switch", order, moveAt, onLimit, moveBack } };
};
