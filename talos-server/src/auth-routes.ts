import { SIGN_IN_CLOSED, SIGN_IN_RESULT_PARAM, buildPagePath, type CurrentUserResponse, type Logger } from "talos-shared";
import type { ServerConfig } from "./config";
import { COOKIE_NAMES, GITHUB_USER_AGENT, NO_STORE, SIGN_IN_STATE_LIFETIME_MS } from "./constants";
import { sessionOptionsFor, type RequestChecks } from "./request-checks";
import type { SettingsTable } from "./settings-table";
import type { SignInsTable } from "./sign-ins-table";
import { createGithubSignIn } from "./talos-sign-in";
import { textResponse } from "./utils/request";

const HOME_PAGE_PATH = buildPagePath(["machines"]);

type AuthTables = { signInsTable: SignInsTable; settingsTable: SettingsTable };

export const createAuthRoutes = (
  config: ServerConfig,
  checks: RequestChecks,
  { signInsTable, settingsTable }: AuthTables,
  onSignedOut: (personId: string) => void,
  log: Logger,
) => {
  const githubSignIn = createGithubSignIn({
    ...sessionOptionsFor(config),
    github: {
      clientId: config.githubClientId,
      clientSecret: config.githubClientSecret,
      callbackUrl: config.signInCallbackUrl,
      userAgent: GITHUB_USER_AGENT,
    },
    signInStateCookieName: COOKIE_NAMES.signInState,
    signInStateLifetimeMs: SIGN_IN_STATE_LIFETIME_MS,
    store: signInsTable,
    // A new person gets in only while the admin's switch is on; the admin
    // always does, so a fresh server can't lock its own admin out.
    mayJoin: async (signInId) => checks.isAdminSignIn(signInId) || (await settingsTable.readSettings()).allowNewPeople,
    signedInPath: HOME_PAGE_PATH,
    turnedAwayPath: `${HOME_PAGE_PATH}?${SIGN_IN_RESULT_PARAM}=${SIGN_IN_CLOSED}`,
    // Signing out everywhere also closes the person's open pages.
    onSignedOut: (person) => onSignedOut(person.personId),
    log,
  });

  const currentUser = async (request: Request): Promise<Response> => {
    const person = await checks.readSignedInPerson(request);
    if (!person) {
      log.detail("page opened by someone not signed in");
      return textResponse("Not signed in", 401);
    }
    log.detail(`page opened by ${person.displayName}`);
    const isAdmin = checks.isAdminSignIn(person.signInId);
    // Per-person data must never be cached or replayed by a shared cache.
    return Response.json({ displayName: person.displayName, isAdmin } satisfies CurrentUserResponse, NO_STORE);
  };

  return {
    signIn: githubSignIn.startSignIn,
    signInCallback: githubSignIn.finishSignIn,
    signOut: githubSignIn.signOut,
    currentUser,
  };
};
