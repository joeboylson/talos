// Which account a worker should use now. Pure: the program reads usage, keeps
// what each worker is on, and passes in the time.
import type { Rules } from "./rules";
import { limitsHit, type LimitHit, type Usage } from "./usage";

export type ChoiceReason =
  | "pinned"
  | "first-with-room"
  | "has-room"
  | "moved"
  | "moved-back"
  | "notify-only"
  | "all-at-limit"
  | "no-account";

// hits: every limit reached among the rules' accounts, for a program to tell
// someone about (newHits says which are new since the last choice).
export type Choice = { account: string | null; reason: ChoiceReason; hits: LimitHit[] };

export type ChoiceInput = {
  accounts: readonly string[];
  rules: Rules;
  usage: Readonly<Record<string, Usage>>;
  // What the worker is on now; null for one about to start.
  current: string | null;
  nowMs: number;
};

const NO_ACCOUNT: Choice = { account: null, reason: "no-account", hits: [] };

// When an account at its limits has room again: its last limit to reset.
// An unknown reset time counts as never.
const freeAtMs = (hits: readonly LimitHit[]): number => Math.max(...hits.map(({ resetsAtMs }) => resetsAtMs ?? Infinity));

export const chooseAccount = ({ accounts, rules, usage, current, nowMs }: ChoiceInput): Choice => {
  if (rules.kind === "pin") return accounts.includes(rules.account) ? { account: rules.account, reason: "pinned", hits: [] } : NO_ACCOUNT;

  const order = rules.order.filter((name) => accounts.includes(name));
  if (order.length === 0) return NO_ACCOUNT;
  const hitsByAccount = new Map(order.map((name) => [name, limitsHit(name, usage[name], rules.moveAt, nowMs)]));
  const hits = [...hitsByAccount.values()].flat();
  const hasRoom = (name: string) => hitsByAccount.get(name)?.length === 0;
  const firstWithRoom = order.find(hasRoom);
  const isOnOne = current !== null && order.includes(current);

  if (!isOnOne) {
    if (firstWithRoom) return { account: firstWithRoom, reason: "first-with-room", hits };
    const soonestFree = order.reduce((best, name) => (freeAtMs(hitsByAccount.get(name)!) < freeAtMs(hitsByAccount.get(best)!) ? name : best));
    return { account: soonestFree, reason: "all-at-limit", hits };
  }
  if (rules.onLimit === "notify") return { account: current, reason: hasRoom(current) ? "has-room" : "notify-only", hits };
  const isEarlierFree = firstWithRoom !== undefined && order.indexOf(firstWithRoom) < order.indexOf(current);
  if (rules.moveBack && isEarlierFree) return { account: firstWithRoom, reason: "moved-back", hits };
  if (hasRoom(current)) return { account: current, reason: "has-room", hits };
  if (firstWithRoom) return { account: firstWithRoom, reason: "moved", hits };
  return { account: current, reason: "all-at-limit", hits };
};

// The hits in after that weren't in before, so a limit is told about once.
export const newHits = (before: readonly LimitHit[], after: readonly LimitHit[]): LimitHit[] =>
  after.filter((hit) => !before.some(({ account, limit }) => account === hit.account && limit === hit.limit));
