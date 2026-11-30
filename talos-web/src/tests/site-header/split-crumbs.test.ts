import { expect, test } from "bun:test";
import { splitCrumbs } from "../../components/site-header";

const crumbs = (...labels: string[]) => labels.map((label) => ({ label }));
const shown = (labels: string[], isMobile: boolean) => {
  const { first, inMenu, last } = splitCrumbs(crumbs(...labels), isMobile);
  return [first, inMenu, last].map((part) => part.map(({ label }) => label));
};

test("a short trail is shown whole", () => {
  expect(shown(["Folders", "atlas / code"], true)).toEqual([[], [], ["Folders", "atlas / code"]]);
  expect(shown(["Folders", "atlas / code", "src", "src"], false)).toEqual([[], [], ["Folders", "atlas / code", "src", "src"]]);
});

test("a long one puts its middle in a menu, and on a phone all but the last", () => {
  const deep = ["Folders", "atlas / code", "a", "b", "c"];
  expect(shown(deep, false)).toEqual([["Folders"], ["atlas / code", "a"], ["b", "c"]]);
  expect(shown(deep, true)).toEqual([[], ["Folders", "atlas / code", "a", "b"], ["c"]]);
});
