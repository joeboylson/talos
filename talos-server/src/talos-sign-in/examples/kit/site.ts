// What every example site shares: a fake GitHub, a sign-in store kept in
// memory (saved to the run folder at the end), and a site on localhost whose
// /sign-in, /back and /sign-out go to the module. Each example adds its own
// pages and decides who may join.
import { createGithubSignIn, type GithubSignInOptions, type NewSignIn, type SignedInPerson, type StoredSignIn } from "../../index";
import { startFakeGithub, type GithubAccount } from "./fake-github";

const APP = { clientId: "example-app", clientSecret: "example-app-secret" };
const MINUTE_MS = 60 * 1000;

type SiteRoute = (request: Request, person: { read: () => Promise<SignedInPerson | null>; readTrusted: () => Promise<SignedInPerson | null> }) => Promise<Response>;

type SiteOptions = {
  accounts: GithubAccount[];
  mayJoin: (signInId: string) => Promise<boolean>;
  routes: Record<string, SiteRoute>;
  sessionLifetimeMs?: number;
  onSignedOut?: GithubSignInOptions["onSignedOut"];
};

type StoredRow = StoredSignIn & Partial<NewSignIn>;

export const startSite = ({ accounts, mayJoin, routes, sessionLifetimeMs = 60 * MINUTE_MS, onSignedOut }: SiteOptions) => {
  const github = startFakeGithub(accounts, APP);
  const signIns = new Map<string, StoredRow>();
  const store = {
    findSignIn: async (signInId: string) => signIns.get(signInId) ?? null,
    saveSignIn: async (signIn: NewSignIn) => !signIns.has(signIn.signInId) && Boolean(signIns.set(signIn.signInId, signIn)),
    endSessions: async (signInId: string) => {
      const signIn = signIns.get(signInId);
      if (signIn) signIns.set(signInId, { ...signIn, signOutCount: (signIn.signOutCount ?? 0) + 1 });
    },
  };

  // The site's address is only known once it's up, and the sign-in needs it.
  let signIn: ReturnType<typeof createGithubSignIn> | null = null;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      if (!signIn) throw new Error("the site isn't ready");
      const { pathname } = new URL(request.url);
      if (pathname === "/sign-in") return signIn.startSignIn();
      if (pathname === "/back") return signIn.finishSignIn(request);
      if (pathname === "/sign-out") return signIn.signOut(request);
      const route = routes[pathname];
      if (!route) return new Response("not here", { status: 404 });
      const reader = signIn;
      return route(request, { read: () => reader.readPerson(request), readTrusted: () => reader.readTrustedPerson(request) });
    },
  });
  const origin = `http://127.0.0.1:${server.port}`;
  signIn = createGithubSignIn({
    siteOrigin: origin,
    sessionSecret: "an-example-secret-nobody-should-reuse",
    sessionCookieName: "session",
    sessionLifetimeMs,
    signInStateCookieName: "sign_in_state",
    signInStateLifetimeMs: 10 * MINUTE_MS,
    github: { ...APP, callbackUrl: `${origin}/back`, userAgent: "talos-sign-in-examples" },
    githubUrls: github.urls,
    store,
    mayJoin,
    signedInPath: "/",
    turnedAwayPath: "/?turned-away",
    onSignedOut,
  });

  return {
    origin,
    github,
    signIns: () => [...signIns.values()],
    stop: () => {
      server.stop(true);
      github.stop();
    },
  };
};
