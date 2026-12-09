// The endpoint Claude Code's /usage reads. Anthropic doesn't document it, so
// it may change; janus reads the same one.
export const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
export const CLAUDE_USAGE_BETA = "oauth-2025-04-20";
export const CLAUDE_USAGE_TIMEOUT_MS = 15_000;

// Claude Code uses this login over the one it keeps for the machine.
export const CLAUDE_TOKEN_ENV = "CLAUDE_CODE_OAUTH_TOKEN";

// Claude's two limits, under the names this module gives them.
export const CLAUDE_LIMITS = { fiveHour: "five-hour", weekly: "weekly" } as const;

// What a login is shown as wherever a message might have held it.
export const HIDDEN_LOGIN = "[login]";

export const MAX_PERCENT = 100;
