import { ENV_KEYS } from "./constants";

const LOCAL_HOSTNAMES = ["localhost", "127.0.0.1", "[::1]"];

// The machine key and every command travel over this address, so it must be
// encrypted (wss://), unless the server is on this same computer.
export const isSafeServerUrl = (serverUrl: string): boolean => {
  const url = URL.parse(serverUrl);
  if (!url) return false;
  if (url.protocol === "wss:") return true;
  return url.protocol === "ws:" && LOCAL_HOSTNAMES.includes(url.hostname);
};

// The server's web address is its socket address over http(s):
// ws://host:7070 → http://host:7070.
// From the parsed address, so any spelling the check allowed (WSS://, a space
// first) gives the same origin. It refuses an unsafe address itself, since
// pairing and every board call send the machine key to this origin.
export const httpOriginFromServerUrl = (serverUrl: string): string => {
  if (!isSafeServerUrl(serverUrl)) {
    throw new Error(`${ENV_KEYS.serverUrl} must start with wss:// (ws:// only works for a server on this computer)`);
  }
  const url = new URL(serverUrl.trim());
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  return url.origin;
};
