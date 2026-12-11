export const ENV_KEYS = {
  serverUrl: "TALOS_SERVER_URL",
  machineName: "TALOS_MACHINE_NAME",
  logsMode: "TALOS_LOGS_MODE",
  pairOwner: "TALOS_PAIR_OWNER",
  // Set by talos when it starts a manager, never by the manager (docs/GLOSSARY.md, manager).
  managerName: "TALOS_MANAGER_NAME",
  managerToken: "TALOS_MANAGER_TOKEN",
} as const;

// The server's data routes live under /api, so they never clash with page
// addresses (/machines, /settings). Sign-in and its callback are pages the
// browser itself goes to, and GitHub knows the callback address.
export const SERVER_ROUTES = {
  pageSocket: "/api/sockets/page",
  machineSocket: "/api/sockets/machine",
  machineCheck: "/api/machine/check",
  pairStart: "/api/pair/start",
  pairPoll: "/api/pair/poll",
  pairApprove: "/api/pair/approve",
  pairCollect: "/api/pair/collect",
  machines: "/api/machines",
  boards: "/api/boards",
  managers: "/api/managers",
  signOut: "/api/auth/logout",
  currentUser: "/api/auth/me",
  settings: "/api/settings",
  signIn: "/auth/login",
  signInCallback: "/auth/callback",
} as const;

// Page addresses, one per kind of thing (see docs/GLOSSARY.md).
export const PAGE_KINDS = ["machines", "folders", "sessions", "boards", "settings"] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

// GitHub sends a turned-away new person back to the page with ?signIn=closed.
export const SIGN_IN_RESULT_PARAM = "signIn";
export const SIGN_IN_CLOSED = "closed";

export const BEARER_PREFIX = "Bearer ";

// talos answers questions about its own machine here. 127.0.0.1 only, so
// nothing else on the network can reach it.
export const LOCAL_STATUS_HOST = "127.0.0.1";
export const LOCAL_STATUS_PORT = 7071;
export const LOCAL_STATUS_ROUTE = "/status";

export const RECONNECT_DELAY_MS = 2000;
// The server writes to every socket at least every 30 s; one end that hears
// nothing from the other for this long takes it as gone (asleep, off the
// network) and closes the connection.
export const KEEP_ALIVE_GONE_MS = 75_000;

// WebSocket close codes 4000-4999 are free for apps. The server closes a
// socket with one of these to say why it dropped.
export const WS_CLOSE_CODES = {
  machineReplaced: 4000,
  machineRemoved: 4001,
  signedOut: 4002,
  sessionExpired: 4003,
  // Heard nothing for KEEP_ALIVE_GONE_MS: taken as gone, and free to reconnect.
  silent: 4004,
  // A page so far behind on what was sent to it that its queue hit the cap.
  tooFarBehind: 4005,
} as const;
