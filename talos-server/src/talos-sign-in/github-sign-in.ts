import { randomUUID } from "node:crypto";
import { GITHUB_URLS, type GithubUrls } from "./constants";
import { buildCookie, buildExpiredCookie, cookieName, readCookie } from "./cookies";
import { buildGithubSignInId, buildGithubSignInUrl, fetchGithubUser, type GithubApp, type GithubUser } from "./github";
import { createRandomSecret, isSameSecret } from "./secrets";
import type { Person, StoredSignIn } from "./session-token";
import type { SessionOptions, SignedInPerson } from "./sessions";
import { createSessions } from "./sessions";

export type NewSignIn = { signInId: string; personId: string; displayName: string; linkedAtMs: number };

// Where the program keeps sign-ins. endSessions must add one to the sign-in's
// sign-out count in a single step, so two sign-outs at once both count.
// saveSignIn must save only if no sign-in with that id is there yet, in one
// step, and say false when one was (two first sign-ins at once).
export type SignInStore = {
  findSignIn: (signInId: string) => Promise<StoredSignIn | null>;
  saveSignIn: (signIn: NewSignIn) => Promise<boolean>;
  endSessions: (signInId: string) => Promise<void>;
};

export type SignInLog = { detail: (text: string) => void; event: (text: string) => void; warn: (text: string) => void };

export type GithubSignInOptions = Omit<SessionOptions, "findSignIn"> & {
  github: GithubApp;
  // A fake GitHub's addresses, for tests and examples; real GitHub otherwise.
  githubUrls?: GithubUrls;
  signInStateCookieName: string;
  signInStateLifetimeMs: number;
  store: SignInStore;
  // Asked only for a sign-in seen for the first time; people who've been here
  // before always get in.
  mayJoin: (signInId: string) => Promise<boolean>;
  // Where the browser goes once signed in, and once turned away.
  signedInPath: string;
  turnedAwayPath: string;
  onSignedOut?: (person: SignedInPerson) => void;
  log?: SignInLog;
};

const QUIET_LOG: SignInLog = { detail: () => {}, event: () => {}, warn: () => {} };

const redirectTo = (location: string, cookies: string[]): Response => {
  const headers = new Headers({ Location: location });
  cookies.forEach((cookie) => headers.append("Set-Cookie", cookie));
  return new Response(null, { status: 302, headers });
};

export const createGithubSignIn = (options: GithubSignInOptions) => {
  const { github, githubUrls = GITHUB_URLS, store, mayJoin, signedInPath, turnedAwayPath, onSignedOut, log = QUIET_LOG } = options;
  const sessions = createSessions({ ...options, findSignIn: store.findSignIn });
  const isSecure = options.siteOrigin.startsWith("https:");
  const stateCookieName = cookieName(options.signInStateCookieName, isSecure);
  const clearStateCookie = buildExpiredCookie(stateCookieName, isSecure);

  const startSignIn = (): Response => {
    const signInState = createRandomSecret();
    const signInUrl = buildGithubSignInUrl(githubUrls, github, signInState);
    const stateCookie = buildCookie(stateCookieName, signInState, { maxAgeMs: options.signInStateLifetimeMs, isSecure });
    log.detail("sign-in: sending a visitor to GitHub");
    return redirectTo(signInUrl, [stateCookie]);
  };

  // Finds the person behind a GitHub account, making a new person if this is
  // their first visit and they may join. Null means turned away.
  const findOrCreatePerson = async ({ githubId, login }: GithubUser): Promise<(Person & { signOutCount: number }) | null> => {
    const signInId = buildGithubSignInId(githubId);
    const personOf = (signIn: StoredSignIn) => ({ personId: signIn.personId, signInId, displayName: login, signOutCount: signIn.signOutCount ?? 0 });
    const existingSignIn = await store.findSignIn(signInId);
    if (existingSignIn) {
      log.event(`signed in: ${login}`);
      return personOf(existingSignIn);
    }
    if (!(await mayJoin(signInId))) return null;

    const newSignIn = { signInId, personId: randomUUID(), displayName: login, linkedAtMs: Date.now() };
    const isSaved = await store.saveSignIn(newSignIn);
    if (isSaved) {
      log.event(`new person signed up: ${login}`);
      return personOf(newSignIn);
    }
    // Another first sign-in of this account saved just before this one: use
    // its person, so one account never makes two people.
    const savedFirst = await store.findSignIn(signInId);
    if (!savedFirst) throw new Error(`sign-in ${signInId} was saved at the same time but can't be read back`);
    log.event(`signed in: ${login}`);
    return personOf(savedFirst);
  };

  const finishSignIn = async (request: Request): Promise<Response> => {
    const callbackParams = new URL(request.url).searchParams;
    const code = callbackParams.get("code");
    const returnedState = callbackParams.get("state");
    const expectedState = readCookie(request.headers.get("cookie"), stateCookieName);
    // A matching state proves this sign-in started on this server, not on another site.
    const isStateValid = Boolean(returnedState && expectedState && isSameSecret(returnedState, expectedState));
    if (!code || !isStateValid) {
      log.warn("sign-in failed: GitHub sent someone back without a matching sign-in start");
      return new Response("Sign-in failed. Start again from the page.", { status: 400 });
    }

    log.detail("sign-in: GitHub sent someone back, asking GitHub who they are");
    const githubUser = await fetchGithubUser(code, githubUrls, github);
    const person = await findOrCreatePerson(githubUser);
    if (!person) {
      log.event(`turned away new person ${githubUser.login}: they may not join`);
      return redirectTo(turnedAwayPath, [clearStateCookie]);
    }

    const { signOutCount, ...sessionPerson } = person;
    return redirectTo(signedInPath, [sessions.startSessionCookie(sessionPerson, signOutCount), clearStateCookie]);
  };

  // Ends every session this sign-in has, everywhere.
  const signOut = async (request: Request): Promise<Response> => {
    const person = await sessions.readTrustedPerson(request);
    if (!person) return new Response("Not signed in", { status: 401 });
    await store.endSessions(person.signInId);
    onSignedOut?.(person);
    log.event(`signed out everywhere: ${person.displayName}`);
    return new Response(null, { status: 204, headers: { "Set-Cookie": sessions.endSessionCookie() } });
  };

  return { startSignIn, finishSignIn, signOut, readPerson: sessions.readPerson, readTrustedPerson: sessions.readTrustedPerson };
};

export type GithubSignIn = ReturnType<typeof createGithubSignIn>;
