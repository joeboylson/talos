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

// How often the running talos reads every account's usage (as janus does).
export const ACCOUNTS_CHECK_MS = 120_000;
// How often it looks for a change made by a talos command.
export const ACCOUNTS_FILE_CHECK_MS = 1000;

// Switching's defaults, as janus's: move at 99% of either limit, and back.
export const DEFAULT_MOVE_AT_PERCENT = 99;

// A loose check on a pasted login: one run of visible characters. What
// `claude setup-token` prints is about 100.
export const LOGIN_SHAPE = /^[\x21-\x7e]{10,1000}$/;
