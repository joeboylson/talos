import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { macProfile, runSandboxed, sandboxedArgv, sandboxProblem, type SandboxPlace } from "../../boards/sandbox";

const place: SandboxPlace = { platform: "darwin", folder: "/work/site", tempFolder: "/tmp/t1", hidden: [{ path: "/home/ann/.ssh", isFolder: true }, { path: "/home/ann/.netrc", isFolder: false }], bubblewrap: null };

describe("the sandbox's command line", () => {
  test("macOS: no network, writes only in the folder and temp folder, secrets unreadable", () => {
    const profile = macProfile(place);
    expect(profile).toContain("(deny network*)");
    expect(profile).toContain('(allow file-write* (subpath "/work/site") (subpath "/tmp/t1")');
    expect(profile).toContain('(deny file-read* file-write* (subpath "/home/ann/.ssh"))');
    expect(profile).toContain('(deny file-read* file-write* (literal "/home/ann/.netrc"))');
    expect(sandboxedArgv("make", place)).toEqual(["/usr/bin/sandbox-exec", "-p", profile, "/bin/sh", "-c", "make"]);
  });

  test("a path with a quote can't end the profile's string early", () => {
    expect(macProfile({ ...place, folder: '/work/a") (allow network*' })).toContain('(subpath "/work/a\\") (allow network*")');
  });

  test("Linux: bubblewrap with no network and each secret covered, or no command at all", () => {
    const argv = sandboxedArgv("make", { ...place, platform: "linux", bubblewrap: "/usr/bin/bwrap" });
    expect(argv).toEqual(expect.arrayContaining(["--unshare-net", "--tmpfs", "/home/ann/.ssh", "/dev/null", "/home/ann/.netrc"]));
    expect((argv as string[]).slice(-3)).toEqual(["/bin/sh", "-c", "make"]);
    expect(sandboxedArgv("make", { ...place, platform: "linux" })).toEqual({ problem: expect.stringContaining("no bubblewrap") });
    expect(sandboxedArgv("make", { ...place, platform: "win32" })).toEqual({ problem: expect.stringContaining("has none for win32") });
  });
});

// The real sandbox on this machine, with a made-up home folder.
describe.skipIf(sandboxProblem() !== null)("a command in the sandbox", async () => {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), "talos-sandbox-test-")));
  const home = join(scratch, "home");
  const folder = join(scratch, "site");
  const talosFolder = join(scratch, "talos-home");
  await Promise.all([mkdir(join(home, ".talos"), { recursive: true }), mkdir(join(home, ".ssh"), { recursive: true }), mkdir(folder), mkdir(talosFolder)]);
  await writeFile(join(home, ".talos", "credentials.json"), "machine-key");
  await writeFile(join(home, ".ssh", "id_ed25519"), "ssh-key");
  await writeFile(join(talosFolder, "credentials.json"), "moved-key");
  afterAll(() => rm(scratch, { recursive: true, force: true }));
  const run = (command: string) => runSandboxed(command, folder, 10_000, { home, talosFolder });

  test("a normal command works and writes in its folder", async () => {
    expect(await run("echo hi > made.txt && cat made.txt && echo tmp > \"$TMPDIR/x\"")).toEqual({ exitCode: 0, output: "hi\n" });
    expect(await Bun.file(join(folder, "made.txt")).text()).toBe("hi\n");
  });

  test("it is told about its task, but that can't replace its own HOME", async () => {
    const told = await runSandboxed('echo "$TALOS_TASK $HOME"', folder, 10_000, { home, talosFolder, env: { TALOS_TASK: "E3", HOME: "/elsewhere" } });
    expect(told).toEqual({ exitCode: 0, output: `E3 ${home}\n` });
  });

  test("it can't write outside its folder", async () => {
    const outside = join(scratch, "outside.txt");
    expect((await run(`echo x > '${outside}'`)).exitCode).not.toBe(0);
    expect(await Bun.file(outside).exists()).toBe(false);
  });

  test("it can't read talos's folder or the home folder's secrets", async () => {
    const read = await run(`cat "$HOME/.talos/credentials.json" "$HOME/.ssh/id_ed25519" '${join(talosFolder, "credentials.json")}'`);
    expect(read.exitCode).not.toBe(0);
    expect(read.output).not.toContain("key");
  });

  test("it has no network, even to this machine", async () => {
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("reached") });
    try {
      const fetched = await run(`curl -s -m 3 http://127.0.0.1:${server.port}/`);
      expect(fetched.exitCode).not.toBe(0);
      expect(fetched.output).not.toContain("reached");
    } finally {
      server.stop(true);
    }
  });

  test("it doesn't get this process's environment", async () => {
    process.env.TALOS_TEST_TOKEN = "secret-token";
    try {
      expect((await run('echo "[$TALOS_TEST_TOKEN]"')).output).toBe("[]\n");
    } finally {
      delete process.env.TALOS_TEST_TOKEN;
    }
  });
});
