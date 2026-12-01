import { describe, expect, test } from "bun:test";
import { LIMITS } from "talos-shared";
import { addFolder, findFolder, removeFolder, renameFolder } from "../../folders";

const TALOS = { folderName: "talos", path: "/home/joe/code/talos" };

describe("addFolder", () => {
  test("names a new folder after itself", () => {
    expect(addFolder([], "/home/joe/My Project")).toEqual({
      folders: [{ folderName: "my-project", path: "/home/joe/My Project" }],
      folder: { folderName: "my-project", path: "/home/joe/My Project" },
    });
  });

  test("two folders with the same name get -2", () => {
    const result = addFolder([TALOS], "/home/joe/old/talos");
    expect("folder" in result && result.folder.folderName).toBe("talos-2");
  });

  test("the same path twice is refused", () => {
    expect(addFolder([TALOS], TALOS.path)).toEqual({ problem: "/home/joe/code/talos is already a folder here (talos)" });
  });

  test("the root folder still gets a name", () => {
    const result = addFolder([], "/");
    expect("folder" in result && result.folder.folderName).toBe("unnamed");
  });
});

describe("removeFolder", () => {
  test("removes the folder that was shown", () => {
    expect(removeFolder([TALOS], TALOS)).toEqual({ folders: [], folder: TALOS });
  });

  test("removes nothing if its name went to another folder while it asked", () => {
    const swapped = [{ ...TALOS, folderName: "old" }, { folderName: "talos", path: "/home/joe/other" }];
    expect(removeFolder(swapped, TALOS)).toEqual({ problem: "the folder list changed, so /home/joe/code/talos wasn't removed" });
  });

  test("a folder is found by its name or its full path, and nothing else", () => {
    expect(findFolder([TALOS], "talos")).toEqual(TALOS);
    expect(findFolder([TALOS], TALOS.path)).toEqual(TALOS);
    expect(findFolder([TALOS], `${TALOS.path}/`)).toBeUndefined();
    expect(findFolder([TALOS], "nope")).toBeUndefined();
  });
});

describe("renameFolder", () => {
  const WEB = { folderName: "web", path: "/home/joe/code/web" };

  test("changes the name, never the path", () => {
    expect(renameFolder([TALOS, WEB], "talos", "Main App")).toEqual({
      folders: [{ folderName: "main-app", path: TALOS.path }, WEB],
      folder: { folderName: "main-app", path: TALOS.path },
    });
  });

  test("a name another folder has gets -2", () => {
    const result = renameFolder([TALOS, WEB], "talos", "web");
    expect("folder" in result && result.folder.folderName).toBe("web-2");
  });

  test("an unknown folder is a problem", () => {
    expect(renameFolder([TALOS], "nope", "x")).toEqual({ problem: "this machine has no folder called nope" });
  });
});

describe("the folder cap", () => {
  const foldersOf = (count: number) => Array.from({ length: count }, (_unused, index) => ({ folderName: `f${index}`, path: `/f${index}` }));
  test("a machine can fill up to the cap, and no further", () => {
    expect("folder" in addFolder(foldersOf(LIMITS.maxFolders - 1), "/last")).toBe(true);
    expect(addFolder(foldersOf(LIMITS.maxFolders), "/more")).toEqual({ problem: `this machine already has ${LIMITS.maxFolders} folders` });
  });
});

test(
  "folders added by several talos commands at once are all kept",
  async () => {
    const { mkdtempSync, mkdirSync, realpathSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const home = realpathSync(mkdtempSync(join(tmpdir(), "talos-folders-race-")));
    const index = new URL("../../index.ts", import.meta.url).pathname;
    const folders = Array.from({ length: 8 }, (_, index) => join(home, `p${index}`));
    folders.forEach((folder) => mkdirSync(folder));
    const env = { ...process.env, TALOS_HOME: join(home, "talos"), TALOS_SERVER_URL: "ws://localhost:1" };
    const problems = await Promise.all(
      folders.map(async (folder) => {
        const added = Bun.spawn([process.execPath, index, "folders", "add", folder, "--confirm-path", folder], { env, stdout: "ignore", stderr: "pipe" });
        const said = await new Response(added.stderr).text();
        return (await added.exited) === 0 ? null : said;
      }),
    );
    expect(problems.filter((problem) => problem !== null)).toEqual([]);
    const listed = Bun.spawnSync([process.execPath, index, "folders"], { env }).stdout.toString().trim().split("\n");
    expect(listed).toHaveLength(8);
    rmSync(home, { recursive: true, force: true });
  },
  30_000,
);
