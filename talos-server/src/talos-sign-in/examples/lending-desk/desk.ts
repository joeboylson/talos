import { createBrowser, type Browser } from "../kit/browser";
import { startSite } from "../kit/site";
import { describeMoment, deskScreen, type Desk } from "./view";

const STICK = "copied cookie";
const AFTER_LIFETIME_MS = 100;

// A library's lending desk, on shared computers: the librarian signs in on
// each, someone copies one computer's cookie, then the librarian signs out
// everywhere from another. Later, a session simply runs out.
export const runDesk = async (desk: Desk, say: (line: string) => void) => {
  const signedOut: string[] = [];
  const site = startSite({
    accounts: desk.accounts,
    mayJoin: async () => true,
    sessionLifetimeMs: desk.sessionLifetimeMs,
    onSignedOut: (person) => signedOut.push(person.displayName),
    routes: { "/": async (_request, person) => new Response(deskScreen((await person.read())?.displayName ?? null)) },
  });
  const computers = new Map<string, Browser>(desk.computers.map((computer) => [computer, createBrowser()]));
  const screens = async (): Promise<[string, string][]> =>
    Promise.all([...computers].map(async ([computer, browser]) => [computer, await (await browser.visit(`${site.origin}/`)).text()] as [string, string]));
  const moments: Record<string, [string, string][]> = {};
  const look = async (moment: string) => {
    moments[moment] = await screens();
    say(describeMoment(moment, moments[moment]));
  };

  for (const browser of computers.values()) {
    await browser.visit(site.github.logInUrl(desk.librarian));
    await browser.visit(`${site.origin}/sign-in`);
  }
  const [firstComputer, lastComputer] = [[...computers.values()][0]!, [...computers.values()].at(-1)!];
  const stick = createBrowser();
  stick.copyCookiesFrom(firstComputer, site.origin);
  computers.set(STICK, stick);
  await look("signed in on each");

  const signOut = await lastComputer.visit(`${site.origin}/sign-out`, { method: "POST" });
  say(`${desk.librarian} signs out everywhere: ${signOut.status}, the site was told about ${signedOut.join(", ")}`);
  await look("after signing out");

  await firstComputer.visit(`${site.origin}/sign-in`);
  await look("signed in again on one");
  await Bun.sleep(desk.sessionLifetimeMs + AFTER_LIFETIME_MS);
  await look("after the session's lifetime");

  site.stop();
  return { moments, signedOut };
};
