import { expect, test } from "bun:test";
import { runClub } from "../club";
import { clubPage, isInvited } from "../view";

const ACCOUNTS = [
  { id: 1, login: "ada" },
  { id: 2, login: "mallory" },
];

test("an invite is by login, matched to the account number GitHub signs in with", () => {
  expect(isInvited({ accounts: ACCOUNTS }, ["ada"], "github-id:1")).toBe(true);
  expect(isInvited({ accounts: ACCOUNTS }, ["ada"], "github-id:2")).toBe(false);
  expect(isInvited({ accounts: ACCOUNTS }, ["ada"], "github-id:3")).toBe(false);
});

test("the page says who's reading, or why not", () => {
  expect(clubPage(["Emma"], "ada", false)).toBe("Welcome, ada. Reading: Emma");
  expect(clubPage(["Emma"], null, true)).toBe("Members only, by invite.");
  expect(clubPage(["Emma"], null, false)).toBe("Sign in to see what we're reading.");
});

test("invited people join, strangers are turned away, and members still get in once invites close", async () => {
  const result = await runClub(
    {
      accounts: ACCOUNTS,
      invited: ["ada"],
      books: ["Emma"],
      visits: [
        { login: "ada", note: "joins" },
        { login: "mallory", note: "stranger" },
        { closeInvites: true, note: "closed" },
        { login: "ada", note: "back" },
      ],
    },
    () => {},
  );
  expect(result.pages).toEqual(["Welcome, ada. Reading: Emma", "Members only, by invite.", "Welcome, ada. Reading: Emma"]);
  expect(result.members).toEqual([{ displayName: "ada", signInId: "github-id:1" }]);
  // Coming back isn't a question: only first sign-ins are asked about.
  expect(result.asked).toEqual(["github-id:1", "github-id:2"]);
});
