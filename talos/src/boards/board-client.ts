// Talking to the server's boards with this machine's key. A refusal comes
// back as one line: the board's reason and its code.
import { BEARER_PREFIX, ENV_KEYS, MANAGER_TOKEN_HEADER, SERVER_ROUTES, httpOriginFromServerUrl, type BoardRefusal } from "talos-shared";
import { cliError } from "../cli";
import { readCredentials } from "../credentials";

// `managerToken`: set when a manager talos started is the one calling; it goes
// with every call, and the server finds the manager from it.
export type ServerLink = { origin: string; machineKey: string; managerToken?: string };

export const readServerLink = async (): Promise<ServerLink> => {
  const serverUrl = process.env[ENV_KEYS.serverUrl];
  if (!serverUrl) throw cliError(`${ENV_KEYS.serverUrl} isn't set, so talos doesn't know its server`, "talos status");
  const credentials = await readCredentials(serverUrl);
  if (!credentials) throw cliError("this machine isn't paired with the server yet", "talos connect");
  const managerToken = process.env[ENV_KEYS.managerToken];
  return { origin: httpOriginFromServerUrl(serverUrl), machineKey: credentials.machineKey, ...(managerToken && { managerToken }) };
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const readRefusal = (value: unknown): BoardRefusal | null =>
  isRecord(value) && typeof value.code === "string" && typeof value.reason === "string" ? { code: value.code, reason: value.reason } : null;

// `path` is under /api/boards (or `base`), each part already in the address's own form.
export const callBoards = async <T>(link: ServerLink, method: "GET" | "POST", pathParts: string[], body?: unknown, base: string = SERVER_ROUTES.boards): Promise<T> => {
  const path = [base, ...pathParts.map(encodeURIComponent)].join("/");
  const response = await fetch(new URL(path, link.origin), {
    method,
    headers: {
      Authorization: `${BEARER_PREFIX}${link.machineKey}`,
      ...(link.managerToken !== undefined && { [MANAGER_TOKEN_HEADER]: link.managerToken }),
      ...(body !== undefined && { "Content-Type": "application/json" }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (response.status === 401) throw cliError("the server doesn't know this machine's key", "talos connect");
  const text = await response.text();
  const answer: unknown = (() => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  })();
  if (response.ok) return answer as T;
  const refusal = readRefusal(answer);
  throw cliError(refusal ? `${refusal.reason} (${refusal.code})` : `the server said ${response.status}: ${text.slice(0, 200)}`);
};

export const callManagers = <T>(link: ServerLink, method: "GET" | "POST", pathParts: string[], body?: unknown): Promise<T> => callBoards<T>(link, method, pathParts, body, SERVER_ROUTES.managers);
