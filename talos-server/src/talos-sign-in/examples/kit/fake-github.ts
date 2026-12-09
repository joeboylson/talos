// A small GitHub for the examples, on localhost, standing in for the real one:
// a browser "logs in" at /session?login=<login>, then the usual sign-in round
// trip works for that account. Its codes work once and only with the app's
// secret, as GitHub's do.
import { randomUUID } from "node:crypto";
import type { GithubApp, GithubUrls } from "../../index";

export type GithubAccount = { id: number; login: string };

const LOGGED_IN_COOKIE = "github_login";

export const startFakeGithub = (accounts: GithubAccount[], app: Pick<GithubApp, "clientId" | "clientSecret">) => {
  const accountsByCode = new Map<string, GithubAccount>();
  const accountsByToken = new Map<string, GithubAccount>();

  const authorize = (url: URL, request: Request): Response => {
    const login = new Bun.CookieMap(request.headers.get("cookie") ?? "").get(LOGGED_IN_COOKIE);
    const account = accounts.find((candidate) => candidate.login === login);
    const redirectUri = url.searchParams.get("redirect_uri");
    if (url.searchParams.get("client_id") !== app.clientId || !redirectUri) return new Response("unknown app", { status: 400 });
    if (!account) return new Response("log in to GitHub first", { status: 401 });
    const code = randomUUID();
    accountsByCode.set(code, account);
    const back = new URL(redirectUri);
    back.searchParams.set("code", code);
    back.searchParams.set("state", url.searchParams.get("state") ?? "");
    return Response.redirect(back.toString(), 302);
  };

  const swapCode = async (request: Request): Promise<Response> => {
    const body = (await request.json()) as { client_id?: string; client_secret?: string; code?: string };
    const account = accountsByCode.get(body.code ?? "");
    accountsByCode.delete(body.code ?? "");
    const isOurApp = body.client_id === app.clientId && body.client_secret === app.clientSecret;
    if (!account || !isOurApp) return Response.json({ error_description: "bad code" });
    const token = randomUUID();
    accountsByToken.set(token, account);
    return Response.json({ access_token: token });
  };

  const user = (request: Request): Response => {
    const account = accountsByToken.get((request.headers.get("authorization") ?? "").replace("Bearer ", ""));
    if (!request.headers.get("user-agent")) return new Response("needs a User-Agent", { status: 403 });
    return account ? Response.json(account) : new Response("bad token", { status: 401 });
  };

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/session") {
        const cookie = `${LOGGED_IN_COOKIE}=${url.searchParams.get("login")}; Path=/`;
        return new Response("logged in to GitHub", { headers: { "Set-Cookie": cookie } });
      }
      if (url.pathname === "/login/oauth/authorize") return authorize(url, request);
      if (url.pathname === "/login/oauth/access_token") return swapCode(request);
      if (url.pathname === "/user") return user(request);
      return new Response("not here", { status: 404 });
    },
  });
  const origin = `http://127.0.0.1:${server.port}`;
  const urls: GithubUrls = {
    authorize: `${origin}/login/oauth/authorize`,
    accessToken: `${origin}/login/oauth/access_token`,
    user: `${origin}/user`,
  };

  return { urls, logInUrl: (login: string) => `${origin}/session?login=${login}`, stop: () => server.stop(true) };
};
