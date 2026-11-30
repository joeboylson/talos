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
] as const)("readPageLocation(%p)", (pathname, pageKind, machineName, sessionName) => {
  expect(readPageLocation(pathname)).toEqual({ pageKind, machineName, sessionName });
});

test("buildLocationPath is readPageLocation's opposite", () => {
  const sessionLocation = { pageKind: "sessions", machineName: "atlas", sessionName: "fix-login" } as const;
  expect(buildLocationPath(sessionLocation)).toBe("/sessions/atlas/fix-login");
  expect(readPageLocation(buildLocationPath(sessionLocation))).toEqual(sessionLocation);
  expect(buildLocationPath({ pageKind: "folders", machineName: null, sessionName: null })).toBe("/folders");
  expect(buildLocationPath({ pageKind: "sessions", machineName: "atlas", sessionName: null })).toBe("/sessions");
});

test.each([
  ["/folders/atlas/code", ["atlas", "code"]],
  ["/folders/atlas/code/apps/web/", ["atlas", "code", "apps", "web"]],
  ["/folders/atlas/code/src/src", ["atlas", "code", "src", "src"]],
  ["/folders/atlas/code/a%20b%25%3F%23%5C", ["atlas", "code", "a b%?#\\"]],
  ["/folders/atlas/code/cafe%CC%81", ["atlas", "code", "cafe\u0301"]],
])("%s is a folder", (pathname, [machineName, folderName, ...subfolderPath]) => {
  expect(readPageLocation(pathname)).toEqual({ pageKind: "folders", machineName: null, sessionName: null, folder: { machineName: machineName!, folderName: folderName!, subfolderPath } });
});

test.each(["/folders/atlas", "/folders/atlas/code/%", "/folders/atlas/code/%ff", "/folders/atlas/code/%2e%2e", "/folders/atlas/code/a%2Fb", "/folders/atlas/code/a%00b"])(
  "%s can't be a folder, and doesn't throw",
  (pathname) => {
    expect(readPageLocation(pathname)).toEqual({ pageKind: "folders", machineName: null, sessionName: null, folder: null });
  },
);

test("a badly encoded address elsewhere doesn't throw either", () => {
  expect(readPageLocation("/sessions/%/x").pageKind).toBe("sessions");
});
