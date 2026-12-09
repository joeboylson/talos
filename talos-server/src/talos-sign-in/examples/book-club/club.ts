import { createBrowser } from "../kit/browser";
import { startSite } from "../kit/site";
import { clubPage, describeVisit, isInvited, type Club } from "./view";

// Each visit is a fresh browser: it logs in to GitHub, then signs in to the club.
export const runClub = async (club: Club, say: (line: string) => void) => {
  let invited = club.invited;
  const asked: string[] = [];
  const site = startSite({
    accounts: club.accounts,
    mayJoin: async (signInId) => {
      asked.push(signInId);
      return isInvited(club, invited, signInId);
    },
    routes: {
      "/": async (request, person) => {
        const wasTurnedAway = new URL(request.url).searchParams.has("turned-away");
        return new Response(clubPage(club.books, (await person.read())?.displayName ?? null, wasTurnedAway));
      },
    },
  });

  const pages: string[] = [];
  for (const visit of club.visits) {
    if ("closeInvites" in visit) {
      invited = [];
      say(describeVisit(visit.note, "(invites closed)"));
      continue;
    }
    const browser = createBrowser();
    await browser.visit(site.github.logInUrl(visit.login));
    const page = await (await browser.visit(`${site.origin}/sign-in`)).text();
    pages.push(page);
    say(describeVisit(visit.note, page));
  }

  const members = site.signIns().map(({ displayName, signInId }) => ({ displayName, signInId }));
  site.stop();
  return { pages, members, asked };
};
