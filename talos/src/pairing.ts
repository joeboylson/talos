import { askYesNo } from "./ask";
import {
  BEARER_PREFIX,
  buildPagePath,
  ENV_KEYS,
  PAIR_CODE_PARAMETER,
  PAIR_POLL_INTERVAL_MS,
  SERVER_ROUTES,
  type Logger,
  type MachineCheckResponse,
  type PairCollectResponse,
  type PairPollResponse,
  type PairStartResponse,
} from "talos-shared";
import { rm } from "node:fs/promises";
import { WAITING_PAIRING_FILE } from "./constants";
import { forgetCredentials, readCredentials, saveCredentials } from "./credentials";
import { writePrivately } from "./talos-folder";
import { pairDevice, type HubCalls, type WaitingStore } from "./talos-pairing";

const postJson = async <T>(url: URL, body: unknown): Promise<T> => {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${url.pathname} failed: ${response.status} ${await response.text()}`);
  // The server's reply shapes live in talos-shared, so both sides agree on them.
  return (await response.json()) as T;
};

// The name the server knows this machine by, or null if it no longer knows the key.
export const fetchMachineName = async (serverOrigin: string, machineKey: string, log: Logger): Promise<string | null> => {
  const response = await fetch(new URL(SERVER_ROUTES.machineCheck, serverOrigin), {
    headers: { Authorization: `${BEARER_PREFIX}${machineKey}` },
  });
  if (response.status === 401) {
    log.event("talos: the server doesn't know this machine's key any more; pairing again");
    return null;
  }
  if (!response.ok) throw new Error(`machine check failed: ${response.status}`);
  // Anything but a name (a proxy's page, another server) is a failed check to
  // try again, never a sign to throw the key away.
  const { machineName } = ((await response.json().catch(() => ({}))) ?? {}) as Partial<MachineCheckResponse>;
  if (typeof machineName !== "string" || !machineName) throw new Error("machine check: the reply had no machine name");
  log.detail(`talos: the server knows this machine as ${machineName}`);
  return machineName;
};

type PairedMachine = { machineKey: string; machineName: string };

// Whether the person who approved this machine is its owner. A talos running
// in the background can't ask, so it accepts only the GitHub login set in
// TALOS_PAIR_OWNER; one in a terminal asks.
const confirmApprover = async (approvedBy: string, expectedOwner: string | undefined, log: Logger): Promise<boolean> => {
  if (expectedOwner) return approvedBy.toLowerCase() === expectedOwner.trim().toLowerCase();
  if (!process.stdin.isTTY) {
    log.warn(`talos: can't ask whether ${approvedBy} is this machine's owner; set ${ENV_KEYS.pairOwner} to your GitHub login`);
    return false;
  }
  return askYesNo(`The code was entered by ${approvedBy}. Is that you?`, false);
};

const pairingLink = (serverOrigin: string, userCode: string): string =>
  `${serverOrigin}${buildPagePath(["machines"])}?${PAIR_CODE_PARAMETER}=${encodeURIComponent(userCode)}`;

// The code this machine is waiting on is kept in a file, so a talos started
// again (after a crash, Ctrl-C or a service restart) shows the same one.
const waitingStore: WaitingStore = {
  read: () => Bun.file(WAITING_PAIRING_FILE).json().catch(() => null),
  save: (waiting) => writePrivately(WAITING_PAIRING_FILE, JSON.stringify(waiting)),
  forget: () => rm(WAITING_PAIRING_FILE, { force: true }),
};

const serverCalls = (serverOrigin: string): HubCalls<PairCollectResponse> => ({
  start: async (machineName) => {
    const { pairingId, userCode, expiresAtMs } = await postJson<PairStartResponse>(new URL(SERVER_ROUTES.pairStart, serverOrigin), { machineName });
    return { pairingId, code: userCode, expiresAtMs };
  },
  check: async (pairingId) => {
    const pollResult = await postJson<PairPollResponse>(new URL(SERVER_ROUTES.pairPoll, serverOrigin), { pairingId });
    return pollResult.status === "approved" ? { status: "approved", approver: pollResult.approvedBy } : pollResult;
  },
  collect: (pairingId) => postJson<PairCollectResponse>(new URL(SERVER_ROUTES.pairCollect, serverOrigin), { pairingId }),
});

// Shows a code for its owner to type into the page, waits for someone to
// enter it, checks it was the owner, and only then collects the key.
export const pairMachine = async (serverOrigin: string, machineName: string, log: Logger): Promise<PairedMachine> => {
  const paired = await pairDevice({
    hub: serverOrigin,
    deviceName: machineName,
    calls: serverCalls(serverOrigin),
    store: waitingStore,
    confirmApprover: (approvedBy) => confirmApprover(approvedBy, process.env[ENV_KEYS.pairOwner], log),
    checkEveryMs: PAIR_POLL_INTERVAL_MS,
    // The link opens the pairing dialog with the code filled in; the code is
    // there to type for a page opened some other way.
    onCode: ({ code }) => {
      log.event(`\ntalos: this machine isn't paired yet. To pair it, open:\n`);
      log.event(`    ${pairingLink(serverOrigin, code)}\n`);
      log.event(`talos: or enter ${code} under "Pair a machine" on the page.\n`);
    },
    onStillWaiting: () => log.detail("talos: still waiting for the code to be entered"),
    onExpired: () => log.event("talos: that code ran out; here's a new one."),
  });
  if (!paired.ok) {
    throw new Error(`talos: not pairing with ${paired.approver}. Someone else may have seen the code; start talos again for a new one`);
  }
  log.event(`talos: paired as ${paired.key.machineName} for ${paired.approver}; saving this machine's key`);
  return paired.key;
};

// This machine's key and the server's name for it: the saved key if the
// server still knows it, else a new one from pairing. A saved key the server
// no longer knows (the machine was removed from the page) is thrown away.
export const acceptMachine = async (serverUrl: string, serverOrigin: string, wantedMachineName: string, log: Logger): Promise<PairedMachine> => {
  const savedCredentials = await readCredentials(serverUrl);
  const knownMachineName = savedCredentials && (await fetchMachineName(serverOrigin, savedCredentials.machineKey, log));
  if (savedCredentials && knownMachineName) {
    if (savedCredentials.machineName !== knownMachineName) await saveCredentials({ ...savedCredentials, machineName: knownMachineName });
    return { machineKey: savedCredentials.machineKey, machineName: knownMachineName };
  }
  if (savedCredentials) await forgetCredentials();
  const pairedMachine = await pairMachine(serverOrigin, wantedMachineName, log);
  await saveCredentials({ serverUrl, ...pairedMachine });
  return pairedMachine;
};
