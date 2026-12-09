// A pretend browser for the examples: it keeps cookies per origin, follows
// redirects, and sends an Origin header on a POST like a real one. It sends
// cookies on a cross-site POST too (an old browser's way), so the examples can
// show the site itself turning that down.
const MOST_REDIRECTS = 10;

type Jar = Map<string, Map<string, string>>;

const keepCookies = (jar: Jar, origin: string, response: Response): Jar => {
  const cookies = new Map(jar.get(origin) ?? []);
  response.headers.getSetCookie().forEach((setCookie) => {
    const [pair = "", ...flags] = setCookie.split(";").map((part) => part.trim());
    const [name = "", value = ""] = pair.split(/=(.*)/s);
    const isExpired = flags.some((flag) => flag.toLowerCase() === "max-age=0");
    if (isExpired) cookies.delete(name);
    else cookies.set(name, value);
  });
  return new Map(jar).set(origin, cookies);
};

const cookieHeaderFor = (jar: Jar, origin: string): string =>
  [...(jar.get(origin) ?? new Map<string, string>())].map(([name, value]) => `${name}=${value}`).join("; ");

// stopAtRedirect: hand back the first redirect instead of following it.
type VisitOptions = { method?: "GET" | "POST"; fromOrigin?: string; stopAtRedirect?: boolean };

export const createBrowser = () => {
  let jar: Jar = new Map();

  const visit = async (url: string, { method = "GET", fromOrigin, stopAtRedirect = false }: VisitOptions = {}): Promise<Response> => {
    let nextUrl = new URL(url);
    let nextMethod = method;
    for (let redirects = 0; redirects <= MOST_REDIRECTS; redirects += 1) {
      const origin = nextMethod === "POST" ? (fromOrigin ?? nextUrl.origin) : null;
      const headers = new Headers({ cookie: cookieHeaderFor(jar, nextUrl.origin) });
      if (origin) headers.set("origin", origin);
      const response = await fetch(nextUrl, { method: nextMethod, headers, redirect: "manual" });
      jar = keepCookies(jar, nextUrl.origin, response);
      const location = response.headers.get("location");
      if (!location || response.status < 300 || response.status >= 400 || stopAtRedirect) return response;
      nextUrl = new URL(location, nextUrl);
      nextMethod = "GET";
    }
    throw new Error(`more than ${MOST_REDIRECTS} redirects from ${url}`);
  };

  return {
    visit,
    cookiesFor: (origin: string): Map<string, string> => new Map(jar.get(origin) ?? []),
    // What a thief with a copy of the cookies would have.
    copyCookiesFrom: (other: { cookiesFor: (origin: string) => Map<string, string> }, origin: string): void =>
      void (jar = new Map(jar).set(origin, other.cookiesFor(origin))),
  };
};

export type Browser = ReturnType<typeof createBrowser>;
