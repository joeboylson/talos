import { expect, test } from "bun:test";
import { runDesk } from "../desk";
import { describeMoment, deskScreen } from "../view";

test("a screen says who's lending, and a moment lists every screen", () => {
  expect(deskScreen("rosa")).toBe("lending as rosa");
  expect(deskScreen(null)).toBe("signed out");
  expect(describeMoment("now", [["a", "x"], ["b", "y"]])).toBe(`${"now".padEnd(30)} a: x | b: y`);
});

test("signing out everywhere ends every computer's session and a copied cookie; a session also runs out", async () => {
  const result = await runDesk(
    { accounts: [{ id: 1, login: "rosa" }], librarian: "rosa", computers: ["front", "back"], sessionLifetimeMs: 1000 },
    () => {},
  );
  const everyone = (screen: string): [string, string][] => [
    ["front", screen],
    ["back", screen],
    ["copied cookie", screen],
  ];
  expect(result.moments["signed in on each"]).toEqual(everyone("lending as rosa"));
  expect(result.moments["after signing out"]).toEqual(everyone("signed out"));
  expect(result.moments["signed in again on one"]).toEqual([
    ["front", "lending as rosa"],
    ["back", "signed out"],
    ["copied cookie", "signed out"],
  ]);
  expect(result.moments["after the session's lifetime"]).toEqual(everyone("signed out"));
  expect(result.signedOut).toEqual(["rosa"]);
}, 10_000);
