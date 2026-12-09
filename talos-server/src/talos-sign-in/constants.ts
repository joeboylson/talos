export type GithubUrls = { authorize: string; accessToken: string; user: string };

export const GITHUB_URLS: GithubUrls = {
  authorize: "https://github.com/login/oauth/authorize",
  accessToken: "https://github.com/login/oauth/access_token",
  user: "https://api.github.com/user",
};

export const RANDOM_SECRET_BYTES = 32;
