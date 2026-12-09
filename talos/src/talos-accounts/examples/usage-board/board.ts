// The office's accounts read through the real Claude reader, with fetch
// answered from recorded answers instead of Anthropic.
import { checkUsage, claudeUsageReader, type Account, type FetchLike, type Usage, type UsageCheck } from "../../index";
import { START_MS } from "../kit/kit";

export type Recorded = { status: number; body: unknown };
export type OfficeData = { accounts: Account[]; answers: Record<string, Recorded>; lastKnown: Record<string, Usage> };

const BEARER = "Bearer ";

// Answers by the login in the request, as the service would.
export const recordedFetch = (answers: Record<string, Recorded>, asked: string[] = []): FetchLike => async (url, init) => {
  asked.push(url);
  const login = new Headers(init.headers).get("Authorization")?.slice(BEARER.length) ?? "";
  const recorded = answers[login];
  return recorded ? Response.json(recorded.body, { status: recorded.status }) : new Response("unknown login", { status: 401 });
};

export const readOffice = (data: OfficeData, asked: string[] = []): Promise<UsageCheck> =>
  checkUsage({ accounts: data.accounts, readUsage: claudeUsageReader({ fetch: recordedFetch(data.answers, asked), now: () => START_MS }), lastKnown: data.lastKnown });
