import { expect, test } from "bun:test";
import { LIMITS } from "talos-shared";
import { addRecentFolder, allowedRecentFolders } from "../../recent-folders";

test("the newest goes first, once each, and the oldest is dropped", () => {
  const full = Array.from({ length: LIMITS.maxRecentFolders }, (_, index) => ({ path: `/code/${index}`, startedAtMs: 100 - index }));
  const again = { path: "/code/2", startedAtMs: 200 };
  expect(addRecentFolder(full, again)).toEqual([again, ...full.filter(({ path }) => path !== again.path)]);
  const added = { path: "/code/new", startedAtMs: 200 };
  expect(addRecentFolder(full, added)).toEqual([added, ...full.slice(0, -1)]);
});

test("only those in a folder that's still allowed are sent", () => {
  const recent = ["/code/web", "/code2", "/code"].map((path) => ({ path, startedAtMs: 1 }));
  expect(allowedRecentFolders(recent, [{ folderName: "code", path: "/code" }]).map(({ path }) => path)).toEqual(["/code/web", "/code"]);
  expect(allowedRecentFolders(recent, [])).toEqual([]);
});
