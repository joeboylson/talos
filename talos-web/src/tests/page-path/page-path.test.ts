import { expect, test } from "bun:test";
import { buildLocationPath, readPageLocation } from "../../hooks/use-page-path";

test.each([
  ["/machines", "machines", null, null],
  ["/folders", "folders", null, null],
  ["/sessions", "sessions", null, null],
  ["/settings/", "settings", null, null],
  ["/sessions/atlas/fix-login", "sessions", "atlas", "fix-login"],
  ["/sessions/atlas", "sessions", null, null],
  ["/machines/atlas/fix-login", "machines", null, null],
  ["/", "machines", null, null],
  ["/nowhere", "machines", null, null],
] as const)("readPageLocation(%p)", (pathname, pageKind, machineName, sessionId) => {
  expect(readPageLocation(pathname)).toEqual({ pageKind, machineName, sessionId });
});

test("buildLocationPath is readPageLocation's opposite", () => {
  const sessionLocation = { pageKind: "sessions", machineName: "atlas", sessionId: "fix-login" } as const;
  expect(buildLocationPath(sessionLocation)).toBe("/sessions/atlas/fix-login");
  expect(readPageLocation(buildLocationPath(sessionLocation))).toEqual(sessionLocation);
  expect(buildLocationPath({ pageKind: "folders", machineName: null, sessionId: null })).toBe("/folders");
  expect(buildLocationPath({ pageKind: "sessions", machineName: "atlas", sessionId: null })).toBe("/sessions");
});

test.each([
  ["/folders/atlas/code", ["atlas", "code"]],
  ["/folders/atlas/code/apps/web/", ["atlas", "code", "apps", "web"]],
  ["/folders/atlas/code/src/src", ["atlas", "code", "src", "src"]],
  ["/folders/atlas/code/a%20b%25%3F%23%5C", ["atlas", "code", "a b%?#\\"]],
  ["/folders/atlas/code/cafe%CC%81", ["atlas", "code", "cafe\u0301"]],
])("%s is a folder", (pathname, [machineName, folderName, ...subfolderPath]) => {
  expect(readPageLocation(pathname)).toEqual({ pageKind: "folders", machineName: null, sessionId: null, folder: { machineName: machineName!, folderName: folderName!, subfolderPath } });
});

test.each(["/folders/atlas", "/folders/atlas/code/%", "/folders/atlas/code/%ff", "/folders/atlas/code/%2e%2e", "/folders/atlas/code/a%2Fb", "/folders/atlas/code/a%00b"])(
  "%s can't be a folder, and doesn't throw",
  (pathname) => {
    expect(readPageLocation(pathname)).toEqual({ pageKind: "folders", machineName: null, sessionId: null, folder: null });
  },
);

test("a badly encoded address elsewhere doesn't throw either", () => {
  expect(readPageLocation("/sessions/%/x").pageKind).toBe("sessions");
});

test.each([
  ["/boards", undefined],
  ["/boards/site", { boardName: "site", taskId: null }],
  ["/boards/site/T3", { boardName: "site", taskId: "T3" }],
  ["/boards/site/a%20b", { boardName: "site", taskId: "a b" }],
] as const)("%s is the boards page, a board or a task", (pathname, board) => {
  const location = readPageLocation(pathname);
  expect(location.pageKind).toBe("boards");
  expect(location.board).toEqual(board);
  expect(buildLocationPath(location)).toBe(pathname);
});
