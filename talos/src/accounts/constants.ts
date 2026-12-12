import { join } from "node:path";
import { TALOS_FOLDER } from "../constants";

// The saved accounts (with their logins), the switching rules and the held
// account. Private: it holds logins.
export const ACCOUNTS_FILE = join(TALOS_FOLDER, "accounts.json");
// What the running talos last chose and read: the current account, why, and
// each account's last known usage. No logins.
export const ACCOUNT_STATE_FILE = join(TALOS_FOLDER, "account-state.json");
// Which account each running session is on, by session id.
export const SESSION_ACCOUNTS_FILE = join(TALOS_FOLDER, "session-accounts.json");
export const SESSION_ACCOUNTS_LOCK_FILE = join(TALOS_FOLDER, "session-accounts.lock");

// How often the running talos reads every account's usage (as janus does).
export const ACCOUNTS_CHECK_MS = 120_000;
// Usage this old is read again with a small check: a one-word reply from
// Claude Code, which reports the account's usage as it runs. Sessions report
// it as they work, so an account in use is never checked. At most one small
// check per account in this time, even when one fails.
export const USAGE_FRESH_MS = 15 * 60_000;
export const SMALL_CHECK_TIMEOUT_MS = 60_000;
// The cheapest model, a one-word answer, in a throwaway folder: no settings
// sources (so none of the person's own hooks or plugins run), no MCP servers
// and no conversation saved. Not --bare: it never reads an OAuth login.
export const SMALL_CHECK_ARGS = [
  "-p",
  "--model",
  "haiku",
  "--output-format",
  "stream-json",
  "--verbose",
  "--setting-sources",
  "",
  "--strict-mcp-config",
  "--no-session-persistence",
  "Reply only: ok",
] as const;

// How often it looks for a change made by a talos command.
export const ACCOUNTS_FILE_CHECK_MS = 1000;

// Switching's defaults, as janus's: move at 99% of either limit, and back.
export const DEFAULT_MOVE_AT_PERCENT = 99;

// A loose check on a pasted login: one run of visible characters. What
// `claude setup-token` prints is about 100.
export const LOGIN_SHAPE = /^[\x21-\x7e]{10,1000}$/;
