import type { GithubAccount } from "../kit/fake-github";

export type Sale = { accounts: GithubAccount[]; baker: string; orders: string[]; prankOrder: string; prankSite: string };
export type Order = { item: string; by: string };

export const ORDER_PARAM = "item";

export const addOrder = (orders: Order[], item: string, by: string): Order[] => [...orders, { item, by }];

export const orderBoard = (orders: Order[]): string =>
  orders.length === 0 ? "(no orders)" : orders.map(({ item, by }) => `${item} (${by})`).join(", ");

export const describeStep = (what: string, status: number, answer: string): string => `${what.padEnd(46)} ${status}  ${answer}`;
