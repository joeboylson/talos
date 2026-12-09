import type { GithubUrls } from "./constants";

export type GithubApp = { clientId: string; clientSecret: string; callbackUrl: string; userAgent: string };

export const buildGithubSignInUrl = (urls: GithubUrls, { clientId, callbackUrl }: GithubApp, signInState: string): string => {
  const signInUrl = new URL(urls.authorize);
  signInUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl,
    state: signInState,
    allow_signup: "false",
  }).toString();
  return signInUrl.toString();
};

// GitHub's permanent number for an account, and its current login. Logins
// can change hands (rename an account and anyone can take the old name), so
// people are known by the number and the login is only shown.
export type GithubUser = { githubId: number; login: string };

// By GitHub's permanent account number, never the login.
export const buildGithubSignInId = (githubId: number): string => `github-id:${githubId}`;

// Swaps the one-time code GitHub sends back for the signed-in person.
export const fetchGithubUser = async (code: string, urls: GithubUrls, app: GithubApp): Promise<GithubUser> => {
  const tokenResponse = await fetch(urls.accessToken, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code,
      redirect_uri: app.callbackUrl,
    }),
  });
  // GitHub's documented reply shape; checked right below.
  const tokenBody = (await tokenResponse.json()) as { access_token?: string; error_description?: string };
  if (!tokenBody.access_token) {
    throw new Error(`GitHub refused the sign-in code: ${tokenBody.error_description ?? tokenResponse.status}`);
  }

  const userResponse = await fetch(urls.user, {
    headers: {
      Authorization: `Bearer ${tokenBody.access_token}`,
      Accept: "application/vnd.github+json",
      // GitHub's API turns away requests without a User-Agent.
      "User-Agent": app.userAgent,
    },
  });
  if (!userResponse.ok) throw new Error(`GitHub user lookup failed: ${userResponse.status}`);
  const githubUser: unknown = await userResponse.json();
  const githubId: unknown = typeof githubUser === "object" && githubUser !== null ? Reflect.get(githubUser, "id") : null;
  const login: unknown = typeof githubUser === "object" && githubUser !== null ? Reflect.get(githubUser, "login") : null;
  if (!Number.isSafeInteger(githubId) || typeof login !== "string") throw new Error("GitHub sent an unexpected user");
  return { githubId: Number(githubId), login };
};
