// The pure part of cli-login: what the `jot login` command prints.
export const loginPrompt = (service: string, code: string): string => `jot: open ${service}/device and enter ${code}`;

export const waitingDots = (checks: number): string => `jot: waiting${".".repeat(checks)}`;

export const loggedIn = (who: string, key: string): string => `jot: logged in as ${who} (key ${key.slice(0, 6)}…saved)`;
