import type { ServerConfig } from "./config";
import { COOKIE_NAMES, SESSION_LIFETIME_MS } from "./constants";
import type { SignInsTable } from "./sign-ins-table";
import { buildGithubSignInId, createSessions, type SignedInPerson } from "./talos-sign-in";

export type { SignedInPerson };

// Talos's session settings for talos-sign-in, shared by the checks here and
// the sign-in routes so both read the same cookie.
export const sessionOptionsFor = (config: ServerConfig) => ({
  siteOrigin: config.publicOrigin,
  sessionSecret: config.sessionSecret,
  sessionCookieName: COOKIE_NAMES.session,
  sessionLifetimeMs: SESSION_LIFETIME_MS,
});

export const createRequestChecks = (config: ServerConfig, signInsTable: SignInsTable) => {
  const sessions = createSessions({ ...sessionOptionsFor(config), findSignIn: signInsTable.findSignIn });
  const adminSignInId = buildGithubSignInId(config.adminGithubId);
  const isAdminSignIn = (signInId: string): boolean => signInId === adminSignInId;

  return { readSignedInPerson: sessions.readPerson, readTrustedPerson: sessions.readTrustedPerson, isAdminSignIn };
};

export type RequestChecks = ReturnType<typeof createRequestChecks>;
