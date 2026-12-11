import type { BunRequest } from "bun";
import type { Logger } from "talos-shared";
import type { BoardRecord, BoardsTable } from "../../boards-table";
import type { ServerConfig } from "../../config";
import { COOKIE_NAMES } from "../../constants";
import type { SocketData } from "../../connections";
import type { SignInRecord, SignInsTable } from "../../sign-ins-table";
import { cookieName, createSessionToken } from "../../talos-sign-in";

export const quietLog: Logger = { event: () => {}, detail: () => {}, warn: () => {} };

export const TEST_ADDRESS = "203.0.113.7";
export const TEST_ORIGIN = "https://talos.test";
export const OTHER_ORIGIN = "https://evil.test";
export const ADMIN_GITHUB_ID = 1;
export const testConfig = {
  publicOrigin: TEST_ORIGIN,
  sessionSecret: "a-session-secret-that-is-long-enough-for-tests",
  adminGithubId: ADMIN_GITHUB_ID,
  githubClientId: "client-id",
  githubClientSecret: "client-secret",
  signInCallbackUrl: `${TEST_ORIGIN}/auth/callback`,
} as ServerConfig;

const SESSION_LIFETIME_FOR_TESTS_MS = 3_600_000;

export const personIdOf = (githubId: number) => `person-${githubId}`;
export const signInOf = (githubId: number): SignInRecord => ({
  signInId: `github-id:${githubId}`,
  personId: personIdOf(githubId),
  displayName: `u${githubId}`,
  linkedAtMs: 0,
});

// Sign-ins for any of these GitHub ids exist; endedAtMs says when each last signed out.
// signOutCounts: how many times a sign-in has signed out everywhere (missing: none).
export const fakeSignInsTable = (githubIds: number[], signOutCounts: Map<string, number> = new Map()) => {
  const endedSignIns: string[] = [];
  const table = {
    findSignIn: async (signInId: string) => {
      const githubId = Number(signInId.replace("github-id:", ""));
      if (!githubIds.includes(githubId)) return null;
      const signOutCount = signOutCounts.get(signInId);
      return { ...signInOf(githubId), ...(signOutCount === undefined ? {} : { signOutCount }) };
    },
    saveSignIn: async () => true,
    endSessions: async (signInId: string) => void endedSignIns.push(signInId),
  } as unknown as SignInsTable;
  return { table, endedSignIns };
};

// A sign-in that's never signed out, for pages that don't test signing out.
const STILL_SIGNED_IN = signInOf(0);
export const stillSignedIn = async () => STILL_SIGNED_IN;

// signOutCount: the sign-in's count when the cookie was made.
export const sessionCookieFor = (githubId: number, signOutCount = 0) => {
  const { signInId, personId, displayName } = signInOf(githubId);
  const times = { expiresAtMs: Date.now() + SESSION_LIFETIME_FOR_TESTS_MS, signOutCount };
  return `${cookieName(COOKIE_NAMES.session, true)}=${createSessionToken({ signInId, personId, displayName }, times, testConfig.sessionSecret)}`;
};

type TestRequest = { method?: string; path?: string; githubId?: number | null; origin?: string | null; body?: unknown; params?: Record<string, string> };

// A request as the router hands it over, signed in as githubId (or no one).
export const testRequest = ({ method = "GET", path = "/x", githubId = null, origin = TEST_ORIGIN, body, params = {} }: TestRequest) => {
  const headers = new Headers();
  if (githubId !== null) headers.set("cookie", sessionCookieFor(githubId));
  if (origin) headers.set("origin", origin);
  const request = new Request(`${TEST_ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return Object.assign(request, { params }) as unknown as BunRequest;
};

// A socket that records what the server sends it, whether it was pinged and how it closed.
// isDropping: it answers sends as Bun does when it drops them (0), as a socket
// backed up past its limit would.
export const fakeSocket = (data: SocketData) => {
  const record = { sent: [] as string[], pinged: false, closedWith: null as number | null, isDropping: false };
  return {
    data,
    record,
    send: (text: string) => (record.isDropping ? 0 : (record.sent.push(text), 1)),
    ping: () => void (record.pinged = true),
    close: (code: number) => void (record.closedWith = code),
  };
};

export const pageData = (personId: string, expiresAtMs = Date.now() + SESSION_LIFETIME_FOR_TESTS_MS): Extract<SocketData, { role: "page" }> => ({
  role: "page",
  personId,
  signInId: STILL_SIGNED_IN.signInId,
  signOutCount: 0,
  displayName: personId,
  expiresAtMs,
  checkedAtMs: Date.now(),
});

export const machineData = (machineId: string, ownerPersonId: string): SocketData => ({
  role: "machine",
  machineId,
  machineName: machineId,
  ownerPersonId,
  checkedAtMs: 0,
});

export const parsedMessages = (sent: string[]) => sent.map((text) => JSON.parse(text) as { type: string } & Record<string, unknown>);

// The boards table in memory, with the real one's rule: a save lands only on
// the version it read. `saves` counts the saves that landed.
export const fakeBoardsTable = () => {
  const rows = new Map<string, BoardRecord>();
  const counts = { saves: 0 };
  const table: BoardsTable = {
    addBoard: async (record) => {
      if (rows.has(record.boardId)) return false;
      rows.set(record.boardId, record);
      return true;
    },
    findBoard: async (boardId) => rows.get(boardId) ?? null,
    saveBoard: async (record, readVersion) => {
      await Promise.resolve();
      if (rows.get(record.boardId)?.version !== readVersion) return "clash";
      rows.set(record.boardId, { ...record, version: readVersion + 1 });
      counts.saves += 1;
      return "saved";
    },
    listOwnBoards: async (personId) => [...rows.values()].filter((record) => record.ownerPersonId === personId),
    listAllBoards: async () => [...rows.values()],
  };
  return { table, counts };
};
