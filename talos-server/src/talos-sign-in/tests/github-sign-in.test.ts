import { afterAll, describe, expect, test } from "bun:test";
import { buildGithubSignInId, createGithubSignIn, type NewSignIn, type StoredSignIn } from "../index";

const SITE = "https://site.test";
const OTHER_SITE = "https://evil.test";
const ADA = { id: 1, login: "ada" };
const NEWCOMER = { id: 99, login: "newcomer" };

// GitHub, on localhost: a code is the account number it signs in as.
const githubCalls: { path: string; body: string; userAgent: string | null }[] = [];
const fakeGithub = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    const path = new URL(request.url).pathname;
    const body = await request.text();
    githubCalls.push({ path, body, userAgent: request.headers.get("user-agent") });
    if (path === "/token") return Response.json({ access_token: `token-${JSON.parse(body).code}` });
    const githubId = Number((request.headers.get("authorization") ?? "").replace("Bearer token-", ""));
    const account = [ADA, NEWCOMER].find((candidate) => candidate.id === githubId);
    return account ? Response.json(account) : new Response("no", { status: 401 });
  },
});
afterAll(() => fakeGithub.stop(true));
const githubUrls = {
  authorize: "https://github.test/authorize",
  accessToken: `http://127.0.0.1:${fakeGithub.port}/token`,
  user: `http://127.0.0.1:${fakeGithub.port}/user`,
};

const setUp = ({ mayJoin = false, siteOrigin = SITE, sessionLifetimeMs = 60_000 } = {}) => {
  const stored = new Map<string, StoredSignIn & Partial<NewSignIn>>([[buildGithubSignInId(ADA.id), { personId: "person-ada" }]]);
  const askedToJoin: string[] = [];
  const signedOut: string[] = [];
  const signIn = createGithubSignIn({
    siteOrigin,
    sessionSecret: "a-long-enough-secret-for-tests",
    sessionCookieName: "s",
    sessionLifetimeMs,
    signInStateCookieName: "st",
    signInStateLifetimeMs: 600_000,
    github: { clientId: "id", clientSecret: "shh", callbackUrl: `${siteOrigin}/back`, userAgent: "tests" },
    githubUrls,
    store: {
      findSignIn: async (signInId) => stored.get(signInId) ?? null,
      saveSignIn: async (signIn) => !stored.has(signIn.signInId) && Boolean(stored.set(signIn.signInId, signIn)),
      endSessions: async (signInId) => {
        const signIn = stored.get(signInId);
        if (signIn) stored.set(signInId, { ...signIn, signOutCount: (signIn.signOutCount ?? 0) + 1 });
      },
    },
    mayJoin: async (signInId) => {
      askedToJoin.push(signInId);
      return mayJoin;
    },
    signedInPath: "/home",
    turnedAwayPath: "/home?closed",
    onSignedOut: (person) => signedOut.push(person.personId),
  });
  return { signIn, stored, askedToJoin, signedOut, cookiePrefix: siteOrigin.startsWith("https:") ? "__Host-" : "" };
};

const setCookies = (response: Response) => response.headers.getSetCookie();
const cookieValue = (response: Response, name: string) =>
  setCookies(response)
    .find((cookie) => cookie.startsWith(`${name}=`))
    ?.split(";")[0]!
    .slice(name.length + 1) ?? null;

// Starts a sign-in, then comes back from GitHub as githubId with the state it was given.
const signInAs = async (setup: ReturnType<typeof setUp>, githubId: number) => {
  const started = setup.signIn.startSignIn();
  const state = new URL(started.headers.get("location")!).searchParams.get("state")!;
  const stateCookie = `${setup.cookiePrefix}st=${cookieValue(started, `${setup.cookiePrefix}st`)}`;
  return setup.signIn.finishSignIn(new Request(`${SITE}/back?code=${githubId}&state=${state}`, { headers: { cookie: stateCookie } }));
};
const sessionCookieOf = (setup: ReturnType<typeof setUp>, response: Response) =>
  `${setup.cookiePrefix}s=${cookieValue(response, `${setup.cookiePrefix}s`)}`;
const fromSite = (cookie: string, origin: string | null = SITE) =>
  new Request(SITE, { method: "POST", headers: origin ? { cookie, origin } : { cookie } });

describe("starting a sign-in", () => {
  test("sends the browser to GitHub with a fresh state, also kept in a short-lived, safe cookie", () => {
    const response = setUp().signIn.startSignIn();
    const location = new URL(response.headers.get("location")!);
    expect(response.status).toBe(302);
    expect(location.origin + location.pathname).toBe(githubUrls.authorize);
    expect(Object.fromEntries(location.searchParams)).toMatchObject({ client_id: "id", redirect_uri: `${SITE}/back`, allow_signup: "false" });
    const [stateCookie] = setCookies(response);
    expect(stateCookie).toBe(`__Host-st=${location.searchParams.get("state")}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600; Secure`);
  });

  test("on plain http the cookie has no Secure flag and no __Host- prefix", () => {
    expect(setCookies(setUp({ siteOrigin: "http://localhost:3000" }).signIn.startSignIn())[0]).toStartWith("st=");
  });
});

describe("finishing a sign-in", () => {
  test.each([
    ["a state from another site", "theirs", "ours", "1"],
    ["no state cookie", "ours", null, "1"],
    ["no code", "ours", "ours", null],
  ])("%s is turned down, without asking GitHub", async (_label, returnedState, cookieState, code) => {
    const callsBefore = githubCalls.length;
    const url = `${SITE}/back?state=${returnedState}${code ? `&code=${code}` : ""}`;
    const headers = cookieState ? { cookie: `__Host-st=${cookieState}` } : undefined;
    const response = await setUp().signIn.finishSignIn(new Request(url, { headers }));
    expect(response.status).toBe(400);
    expect(githubCalls.length).toBe(callsBefore);
  });

  test("someone who's been here before gets a session, without being asked whether they may join", async () => {
    const setup = setUp();
    const response = await signInAs(setup, ADA.id);
    expect(response.headers.get("location")).toBe("/home");
    expect(setCookies(response)).toContain("__Host-st=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure");
    expect(setCookies(response).find((cookie) => cookie.startsWith("__Host-s="))).toEndWith("; Path=/; HttpOnly; SameSite=Lax; Max-Age=60; Secure");
    expect(setup.askedToJoin).toEqual([]);
    expect(await setup.signIn.readPerson(fromSite(sessionCookieOf(setup, response)))).toMatchObject({ personId: "person-ada", displayName: "ada" });
  });

  test("asks GitHub with the app's secret, the callback and a User-Agent", async () => {
    const callsBefore = githubCalls.length;
    await signInAs(setUp(), ADA.id);
    const [tokenCall, userCall] = githubCalls.slice(callsBefore);
    expect(JSON.parse(tokenCall!.body)).toEqual({ client_id: "id", client_secret: "shh", code: "1", redirect_uri: `${SITE}/back` });
    expect(userCall!.userAgent).toBe("tests");
  });

  test("a new person is turned away when they may not join, and nothing is saved", async () => {
    const setup = setUp({ mayJoin: false });
    const response = await signInAs(setup, NEWCOMER.id);
    expect(response.headers.get("location")).toBe("/home?closed");
    expect(setCookies(response).some((cookie) => cookie.startsWith("__Host-s="))).toBe(false);
    expect(setup.stored.has(buildGithubSignInId(NEWCOMER.id))).toBe(false);
    expect(setup.askedToJoin).toEqual([buildGithubSignInId(NEWCOMER.id)]);
  });

  test("a new person who may join is saved by account number and signed in", async () => {
    const setup = setUp({ mayJoin: true });
    const response = await signInAs(setup, NEWCOMER.id);
    const saved = setup.stored.get("github-id:99");
    expect(saved).toMatchObject({ signInId: "github-id:99", displayName: "newcomer" });
    expect((await setup.signIn.readPerson(fromSite(sessionCookieOf(setup, response))))?.personId).toBe(saved!.personId);
  });

  test("two first sign-ins of one account at once make one person", async () => {
    const setup = setUp({ mayJoin: true });
    // Both read "not there yet" before either saves, as two servers would.
    const realFind = setup.stored.get.bind(setup.stored);
    let readsLeftEmpty = 2;
    setup.stored.get = (signInId) => (readsLeftEmpty-- > 0 ? undefined : realFind(signInId));
    const responses = await Promise.all([signInAs(setup, NEWCOMER.id), signInAs(setup, NEWCOMER.id)]);
    const personIds = await Promise.all(responses.map(async (response) => (await setup.signIn.readPerson(fromSite(sessionCookieOf(setup, response))))?.personId));
    expect(personIds[0]).toBe(setup.stored.get("github-id:99")!.personId);
    expect(personIds[1]).toBe(personIds[0]);
  });

  test("GitHub refusing the code fails loud", async () => {
    const setup = setUp();
    const started = setup.signIn.startSignIn();
    const state = new URL(started.headers.get("location")!).searchParams.get("state")!;
    const request = new Request(`${SITE}/back?code=404&state=${state}`, { headers: { cookie: `__Host-st=${state}` } });
    await expect(setup.signIn.finishSignIn(request)).rejects.toThrow("GitHub user lookup failed: 401");
  });
});

describe("reading the person", () => {
  test("the same cookie from another site, or with no origin, reads as signed in but isn't trusted", async () => {
    const setup = setUp();
    const cookie = sessionCookieOf(setup, await signInAs(setup, ADA.id));
    expect(await setup.signIn.readTrustedPerson(fromSite(cookie))).not.toBeNull();
    expect(await setup.signIn.readTrustedPerson(fromSite(cookie, OTHER_SITE))).toBeNull();
    expect(await setup.signIn.readTrustedPerson(fromSite(cookie, null))).toBeNull();
    expect(await setup.signIn.readPerson(fromSite(cookie, OTHER_SITE))).not.toBeNull();
  });

  test("a session past its lifetime is gone", async () => {
    const setup = setUp({ sessionLifetimeMs: 1 });
    const cookie = sessionCookieOf(setup, await signInAs(setup, ADA.id));
    await Bun.sleep(5);
    expect(await setup.signIn.readPerson(fromSite(cookie))).toBeNull();
  });

  test("a cookie under the plain name doesn't count on https", async () => {
    const setup = setUp();
    const cookie = sessionCookieOf(setup, await signInAs(setup, ADA.id)).replace("__Host-", "");
    expect(await setup.signIn.readPerson(fromSite(cookie))).toBeNull();
  });
});

describe("signing out", () => {
  test("ends every session of that sign-in, on every device, and tells the program", async () => {
    const setup = setUp();
    const laptop = sessionCookieOf(setup, await signInAs(setup, ADA.id));
    const phone = sessionCookieOf(setup, await signInAs(setup, ADA.id));
    const response = await setup.signIn.signOut(fromSite(laptop));
    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toBe("__Host-s=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure");
    expect(setup.signedOut).toEqual(["person-ada"]);
    expect(await setup.signIn.readPerson(fromSite(laptop))).toBeNull();
    expect(await setup.signIn.readPerson(fromSite(phone))).toBeNull();
    const again = sessionCookieOf(setup, await signInAs(setup, ADA.id));
    expect(await setup.signIn.readPerson(fromSite(again))).not.toBeNull();
  });

  test("from another site does nothing", async () => {
    const setup = setUp();
    const cookie = sessionCookieOf(setup, await signInAs(setup, ADA.id));
    expect((await setup.signIn.signOut(fromSite(cookie, OTHER_SITE))).status).toBe(401);
    expect(setup.signedOut).toEqual([]);
    expect(await setup.signIn.readPerson(fromSite(cookie))).not.toBeNull();
  });
});
