import { expect, test } from "bun:test";
import { EXIT_CODES } from "../../cli";
import { chooseStartPlace, findSessionId, sessionNameFor } from "../../session-commands";

const code = { folderName: "code", path: "/Users/joe/code" };
const website = { folderName: "website", path: "/Users/joe/code/website" };
const folders = [website, code];

test("a start finds the folder by its name, or by its path", () => {
  expect(chooseStartPlace("website", folders, null)).toEqual({ folder: website, path: website.path });
  expect(chooseStartPlace(".", folders, website.path)).toEqual({ folder: website, path: website.path });
});

test("a path inside a folder starts there, in the deepest folder that holds it", () => {
  expect(chooseStartPlace(".", folders, "/Users/joe/code/api/src")).toEqual({ folder: code, path: "/Users/joe/code/api/src" });
  expect(chooseStartPlace(".", folders, "/Users/joe/code/website/src")).toEqual({ folder: website, path: "/Users/joe/code/website/src" });
});

test("a folder on disk outside all of this machine's comes back to be allowed", () => {
  expect(chooseStartPlace(".", folders, "/Users/joe/code2")).toEqual({ pathToAdd: "/Users/joe/code2" });
});

test("a name that's neither a folder here nor a folder on disk is refused, with the command that lists the ones there are", () => {
  expect(() => chooseStartPlace("secret", folders, null)).toThrow("this machine has no folder called secret");
  try {
    chooseStartPlace("secret", folders, null);
  } catch (error) {
    expect(error).toMatchObject({ fix: "talos folders", exitCode: EXIT_CODES.failed });
  }
});

test("a session is named after the folder it starts in", () => {
  const renamed = { folder: { ...website, folderName: "main-site" }, path: website.path };
  expect(sessionNameFor(renamed, undefined)).toBe("main-site");
  expect(sessionNameFor({ folder: code, path: "/Users/joe/code/My Api" }, undefined)).toBe("My Api");
});

test("--name names it with any text, line breaks made spaces", () => {
  expect(sessionNameFor({ folder: website, path: website.path }, " New homepage @ v2\n")).toBe("New homepage @ v2");
  expect(sessionNameFor({ folder: website, path: website.path }, "  ")).toBe(website.folderName);
});

test("a session is found by its id, or by its name when only one has it", () => {
  const running = [
    { sessionId: "1111", name: "Fix login", folderName: "x", path: "/x", state: "idle" as const, asks: {}, openOutputs: [] },
    { sessionId: "2222", name: "Docs", folderName: "x", path: "/x", state: "idle" as const, asks: {}, openOutputs: [] },
    { sessionId: "3333", name: "Docs", folderName: "x", path: "/x", state: "idle" as const, asks: {}, openOutputs: [] },
  ];
  expect(findSessionId("2222", running)).toBe("2222");
  expect(findSessionId("Fix login", running)).toBe("1111");
  expect(findSessionId("nope", running)).toBe("nope");
  expect(() => findSessionId("Docs", running)).toThrow("more than one session is called Docs");
});
