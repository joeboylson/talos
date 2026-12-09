import { buildGithubSignInId } from "../../index";
import type { GithubAccount } from "../kit/fake-github";

type Visit = { login: string; note: string } | { closeInvites: true; note: string };
export type Club = { accounts: GithubAccount[]; invited: string[]; books: string[]; visits: Visit[] };

// The club's invites are by GitHub login, but a sign-in is known by account number.
export const isInvited = (club: Pick<Club, "accounts">, invited: string[], signInId: string): boolean =>
  club.accounts.some((account) => buildGithubSignInId(account.id) === signInId && invited.includes(account.login));

export const clubPage = (books: string[], reader: string | null, wasTurnedAway: boolean): string => {
  if (reader) return `Welcome, ${reader}. Reading: ${books.join(", ")}`;
  return wasTurnedAway ? "Members only, by invite." : "Sign in to see what we're reading.";
};

export const describeVisit = (note: string, page: string): string => `${note.padEnd(44)} → ${page}`;
