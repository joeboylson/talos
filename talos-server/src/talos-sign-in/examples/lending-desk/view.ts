import type { GithubAccount } from "../kit/fake-github";

export type Desk = { accounts: GithubAccount[]; librarian: string; computers: string[]; sessionLifetimeMs: number };

export const deskScreen = (librarian: string | null): string => (librarian ? `lending as ${librarian}` : "signed out");

// What each computer shows at one moment, as one line.
export const describeMoment = (moment: string, screens: [string, string][]): string =>
  `${moment.padEnd(30)} ${screens.map(([computer, screen]) => `${computer}: ${screen}`).join(" | ")}`;
