import { expect, test } from "bun:test";
import { EXIT_CODES } from "../../cli";
import { chooseStartPlace, sessionNameFor } from "../../session-commands";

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

test("a session is named after the folder it starts in, and made unique among those running", () => {
  const renamed = { folder: { ...website, folderName: "main-site" }, path: website.path };
  expect(sessionNameFor(renamed, undefined, [])).toBe("main-site");
  expect(sessionNameFor({ folder: code, path: "/Users/joe/code/My Api" }, undefined, [])).toBe("my-api");
  expect(sessionNameFor(renamed, undefined, ["main-site", "main-site-2"])).toBe("main-site-3");
});

test("--name names it, written like an identifier", () => {
  expect(sessionNameFor({ folder: website, path: website.path }, "New Homepage", [])).toBe("new-homepage");
});
