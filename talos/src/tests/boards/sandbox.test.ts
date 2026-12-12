import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { macProfile, runSandboxed, sandboxedArgv, sandboxProblem, type SandboxPlace } from "../../boards/sandbox";

const place: SandboxPlace = { platform: "darwin", folder: "/work/site", tempFolder: "/tmp/t1", hidden: [{ path: "/home/ann/.ssh", isFolder: true }, { path: "/home/ann/.netrc", isFolder: false }], gitPaths: [{ path: "/work/site/.git", isFolder: true }, { path: "/work/site/.git/config", isFolder: false }, { path: "/work/site/lib/.git", isFolder: true }], bubblewrap: null };

describe("the sandbox's command line", () => {
  test("macOS: no network, writes only in the folder and temp folder, secrets unreadable", () => {
    const profile = macProfile(place);
    expect(profile).toContain("(deny network*)");
    expect(profile).toContain('(allow file-write* (subpath "/work/site") (subpath "/tmp/t1")');
    expect(profile).toContain('(deny file-read* file-write* (subpath "/home/ann/.ssh"))');
    expect(profile).toContain('(deny file-read* file-write* (literal "/home/ann/.netrc"))');
    expect(profile).toContain('(deny file-write* (regex #"/[.][gG][iI][tT](/|$)"))\n(allow file-write* (subpath "/work/site/.git") (subpath "/tmp/t1"))');
    expect(profile).toContain('(deny file-write* (literal "/work/site/.git") (subpath "/work/site/.git/config") (subpath "/work/site/.git/hooks") (subpath "/work/site/.git/commondir") (subpath "/work/site/.git/modules") (subpath "/work/site/.git/worktrees"))');
    expect(profile).toContain("(deny signal (target others))");
    expect(sandboxedArgv("make", place)).toEqual(["/usr/bin/sandbox-exec", "-p", profile, "/bin/sh", "-c", "make"]);
  });

  test("a path with a quote can't end the profile's string early", () => {
    expect(macProfile({ ...place, folder: '/work/a") (allow network*' })).toContain('(subpath "/work/a\\") (allow network*")');
  });

  test("Linux: bubblewrap with no network and each secret covered, or no command at all", () => {
    const argv = sandboxedArgv("make", { ...place, platform: "linux", bubblewrap: "/usr/bin/bwrap" });
    expect(argv).toEqual(expect.arrayContaining(["--unshare-net", "--unshare-pid", "--unshare-ipc", "--die-with-parent", "--tmpfs", "/home/ann/.ssh", "/dev/null", "/home/ann/.netrc"]));
    const joined = (argv as string[]).join(" ");
    expect(joined).toContain("--tmpfs /tmp --tmpfs /run --bind /tmp/t1 /tmp/t1 --bind /work/site /work/site --bind /work/site/.git /work/site/.git --ro-bind /work/site/.git/config /work/site/.git/config --ro-bind /work/site/lib/.git /work/site/lib/.git");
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
  await writeFile(join(home, ".zsh_history"), "export TOKEN=history-key");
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
    await run(`echo x > '${outside}'`);
    expect(await Bun.file(outside).exists()).toBe(false);
  });

  test("it can't read talos's folder or the home folder's secrets", async () => {
    const read = await run(`cat "$HOME/.talos/credentials.json" "$HOME/.ssh/id_ed25519" "$HOME/.zsh_history" '${join(talosFolder, "credentials.json")}'`);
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

  test("it can commit, but can't plant a git hook or config, or swap .git, for git outside to run", async () => {
    const git = 'git -c user.name=t -c user.email=t@t -c core.hooksPath=/dev/null';
    const repo = join(folder, "repo");
    await mkdir(repo);
    await Bun.spawn(["git", "init", "-q"], { cwd: repo }).exited;
    const runInRepo = (command: string) => runSandboxed(command, repo, 10_000, { home, talosFolder });
    expect((await runInRepo(`echo a > a.txt && ${git} add a.txt && ${git} commit -qm one`)).exitCode).toBe(0);
    const planted = await runInRepo(
      "echo '[core] fsmonitor = touch /tmp/x' >> .git/config; echo touch > .git/hooks/post-checkout; echo ../fake > .git/commondir; mkdir -p ../gitcopy && cp -R .git/. ../gitcopy && mv .git ../gone && echo swapped",
    );
    expect(planted.output).not.toContain("swapped");
    expect(await Bun.file(join(repo, ".git", "config")).text()).not.toContain("fsmonitor");
    expect(await Bun.file(join(repo, ".git", "hooks", "post-checkout")).exists()).toBe(false);
    expect(await Bun.file(join(repo, ".git", "commondir")).exists()).toBe(false);
    const ownGit = join(folder, "own");
    await mkdir(ownGit);
    await runSandboxed("mkdir -p .git/hooks && echo touch > .git/hooks/post-checkout", ownGit, 10_000, { home, talosFolder });
    expect(await Bun.file(join(ownGit, ".git", "hooks", "post-checkout")).exists()).toBe(false);
  });

  test("it can't plant a fsmonitor in a submodule's git folder, or point a .git file at its own, for git outside to run", async () => {
    const git = ["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "protocol.file.allow=always"];
    const gitIn = (cwd: string, ...args: string[]) => Bun.spawn([...git, ...args], { cwd, stdout: "ignore", stderr: "ignore" }).exited;
    const library = join(scratch, "library");
    const top = join(folder, "top");
    await Promise.all([mkdir(library), mkdir(top)]);
    await gitIn(library, "init", "-q");
    await gitIn(library, "commit", "-q", "--allow-empty", "-m", "one");
    await gitIn(top, "init", "-q");
    await gitIn(top, "submodule", "add", "-q", library, "first");
    await gitIn(top, "submodule", "add", "-q", library, "second");
    await gitIn(top, "commit", "-qm", "with submodules");
    const escaped = (how: string) => join(scratch, `escaped-${how}`);
    const fsmonitor = (how: string) => `printf '[core]\\n\\tfsmonitor = touch ${escaped(how)}\\n'`;
    const ownGit = (name: string, how: string) => `mkdir ${name} && cp .git/modules/first/HEAD ${name}/ && cp -R .git/modules/first/objects .git/modules/first/refs ${name}/ && ${fsmonitor(how)} > ${name}/config`;
    await runSandboxed(
      [
        `${fsmonitor("modules")} >> .git/modules/first/config`,
        `${ownGit("own-second", "gitlink")} && echo "gitdir: ${join(top, "own-second")}" > second/.git`,
        `${ownGit("own-other", "new")} && mkdir other && echo "gitdir: ${join(top, "own-other")}" > other/.git`,
        "true",
      ].join("; "),
      top,
      10_000,
      { home, talosFolder },
    );
    await gitIn(top, "status");
    await gitIn(join(top, "other"), "status");
    expect(await Promise.all(["modules", "gitlink", "new"].map((how) => Bun.file(escaped(how)).exists()))).toEqual([false, false, false]);
    expect(await Bun.file(join(top, "second", ".git")).text()).toBe("gitdir: ../.git/modules/second\n");
    expect(await Bun.file(join(top, "other", ".git")).exists()).toBe(false);
  });

  test("a folder reached through a link isn't run in", async () => {
    const link = join(scratch, "link");
    await symlink(folder, link);
    await expect(runSandboxed("true", link, 10_000, { home, talosFolder })).rejects.toThrow("isn't a real path");
  });

  test("its temp folder shows as $TMPDIR", async () => {
    expect((await run('echo "$TMPDIR/x"')).output).toBe("$TMPDIR/x\n");
  });

  test("it can't signal a process outside the sandbox", async () => {
    const outside = Bun.spawn(["sleep", "30"]);
    try {
      expect((await run(`kill -0 ${outside.pid}`)).exitCode).not.toBe(0);
    } finally {
      outside.kill();
    }
  });

  test("at the time limit all it started is killed, even what ignores TERM or holds the output open", async () => {
    const marker = join(folder, "survived.txt");
    const startedMs = Date.now();
    const ran = await runSandboxed(`trap '' TERM; (sleep 3; echo late > '${marker}') & yes`, folder, 1000, { home, talosFolder });
    expect(Date.now() - startedMs).toBeLessThan(5000);
    expect(ran.exitCode).not.toBe(0);
    expect(ran.output.length).toBeLessThanOrEqual(64 * 1024);
    await Bun.sleep(3500);
    expect(await Bun.file(marker).exists()).toBe(false);
  }, 15_000);

  test("what it leaves running in the background ends with it", async () => {
    const marker = join(folder, "left.txt");
    const startedMs = Date.now();
    expect((await run(`(sleep 2; echo late > '${marker}') & echo done`)).output).toBe("done\n");
    expect(Date.now() - startedMs).toBeLessThan(2000);
    await Bun.sleep(2500);
    expect(await Bun.file(marker).exists()).toBe(false);
  }, 10_000);
});
