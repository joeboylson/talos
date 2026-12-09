// The small check: the pinned Claude Code, run once on an account's login, so
// claudeCodeUsageReader can take the usage it reports. Uses a little of the
// account's allowance, so it runs only when nothing else has read the usage.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TALOS_FOLDER } from "../constants";
import type { RunClaudeCode } from "../talos-accounts";
import { buildSessionEnv, findPinnedClaudeCode } from "../talos-sessions";
import { SMALL_CHECK_ARGS, SMALL_CHECK_TIMEOUT_MS } from "./constants";

// env: the account's start settings. Never logged: it holds the login.
export const runSmallCheck: RunClaudeCode = async (env) => {
  const claudeCode = findPinnedClaudeCode(TALOS_FOLDER);
  if (!claudeCode) throw new Error("this machine hasn't the Claude Code version talos runs");
  const folder = await mkdtemp(join(tmpdir(), "talos-usage-check-"));
  try {
    const check = Bun.spawn([claudeCode, ...SMALL_CHECK_ARGS], {
      cwd: folder,
      env: buildSessionEnv(process.env, env),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: SMALL_CHECK_TIMEOUT_MS,
      killSignal: "SIGKILL",
    });
    const output = await new Response(check.stdout).text();
    await check.exited;
    if (check.signalCode) throw new Error(`Claude Code didn't answer within ${SMALL_CHECK_TIMEOUT_MS / 1000}s`);
    return output.split("\n").filter((line) => line.trim() !== "");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};
