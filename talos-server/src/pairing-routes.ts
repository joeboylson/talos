import {
  pickUniqueName,
  toIdentifierName,
  type Logger,
  type PairApproveResponse,
  type PairCollectResponse,
  type PairPollResponse,
  type PairStartResponse,
} from "talos-shared";
import { PAIRING_LIFETIME_MS } from "./constants";
import type { MachinesTable } from "./machines-table";
import type { RequestChecks } from "./request-checks";
import { createPairings, formatDeviceKey, type PairingStore } from "./talos-pairing";
import { hashSecret } from "./utils/crypto";
import { allowAttempt, forgetQuietKeys } from "./utils/rate-limit";
import { readJsonBody, readStringField, textResponse } from "./utils/request";
import { SERVER_LIMITS } from "./limits";

export type Approver = { personId: string; displayName: string };

export const createPairingRoutes = (
  machinesTable: MachinesTable,
  pairingStore: PairingStore<Approver>,
  checks: RequestChecks,
  onMachinePaired: (ownerPersonId: string) => Promise<void>,
  log: Logger,
) => {
  // Waiting pairings are kept in the store, shared by every server instance.
  const pairings = createPairings<Approver>({
    lifetimeMs: PAIRING_LIFETIME_MS,
    maxWaiting: SERVER_LIMITS.maxWaitingPairings,
    maxWaitingPerSource: SERVER_LIMITS.maxWaitingPairingsPerAddress,
    store: pairingStore,
  });
  // shortcut: attempt counts live in each instance's memory, so during a
  // deploy's overlap an address or person gets each limit once per instance;
  // keep them in a table if that ever matters.
  const startTimesByAddress = new Map<string, number[]>();
  const approveTimesByPerson = new Map<string, number[]>();

  const takeAttempt = (timesByKey: Map<string, number[]>, key: string, limit: typeof SERVER_LIMITS.pairStart): boolean => {
    const nowMs = Date.now();
    forgetQuietKeys(timesByKey, nowMs, limit.windowMs);
    const { isAllowed, timesMs } = allowAttempt(timesByKey.get(key) ?? [], nowMs, limit);
    timesByKey.set(key, timesMs);
    return isAllowed;
  };

  // Starting a pairing needs no sign-in (the machine has no key yet), so
  // each address gets a few at a time, and the whole server a fixed number.
  const start = async (request: Request, clientAddress: string): Promise<Response> => {
    if (!takeAttempt(startTimesByAddress, clientAddress, SERVER_LIMITS.pairStart)) {
      log.warn(`turned away pairing requests from ${clientAddress}: too many`);
      return textResponse("Too many pairing requests; wait a few minutes", 429);
    }
    const machineName = readStringField(await readJsonBody(request), "machineName");
    if (!machineName) return textResponse("Missing machineName", 400);
    if (machineName.length > SERVER_LIMITS.maxMachineNameLength) return textResponse("machineName is too long", 400);

    const started = await pairings.start(machineName, clientAddress);
    if (!started.ok && started.reason === "too-many-from-source") {
      log.warn(`turned away a pairing request from ${clientAddress}: it already has machines waiting`);
      return textResponse("Too many pairing requests; wait a few minutes", 429);
    }
    if (!started.ok) {
      log.warn(`turned away a pairing request from "${toIdentifierName(machineName)}": ${SERVER_LIMITS.maxWaitingPairings} machines are already waiting`);
      return textResponse("Too many machines waiting", 429);
    }
    // Never the code itself: anyone who can read the logs could use it.
    log.event(`machine "${toIdentifierName(machineName)}" asked to pair`);
    const { pairingId, code: userCode, expiresAtMs } = started;
    return Response.json({ pairingId, userCode, expiresAtMs } satisfies PairStartResponse);
  };

  const readPairingId = async (request: Request): Promise<string> => readStringField(await readJsonBody(request), "pairingId") ?? "";

  const poll = async (request: Request): Promise<Response> => {
    const checked = await pairings.check(await readPairingId(request));
    if (checked.status !== "approved") return Response.json({ status: checked.status } satisfies PairPollResponse);
    return Response.json({ status: "approved", approvedBy: checked.approver.displayName } satisfies PairPollResponse);
  };

  // Approving only says who wants the machine. No key or machine exists until
  // the machine's own owner confirms, at the machine, that this is them.
  const approve = async (request: Request): Promise<Response> => {
    const person = await checks.readTrustedPerson(request);
    if (!person) return textResponse("Not signed in", 401);
    if (!takeAttempt(approveTimesByPerson, person.personId, SERVER_LIMITS.pairApprove)) {
      log.warn(`${person.displayName} entered too many pairing codes`);
      return textResponse("Too many codes entered; wait a few minutes", 429);
    }
    const typedCode = readStringField(await readJsonBody(request), "userCode");
    if (!typedCode) return textResponse("Missing userCode", 400);

    const approved = await pairings.approve(typedCode, { personId: person.personId, displayName: person.displayName });
    if (!approved.ok) {
      log.detail(`${person.displayName} entered a code no machine is waiting with`);
      return textResponse("No machine is waiting with that code", 404);
    }
    log.event(`${person.displayName} approved "${toIdentifierName(approved.deviceName)}"; waiting for the machine to confirm`);
    return Response.json({ machineName: toIdentifierName(approved.deviceName) } satisfies PairApproveResponse);
  };

  // The machine's owner confirmed at the machine: make the machine and its key,
  // once. The pairing goes as it's collected, in one step in the store.
  const collect = async (request: Request): Promise<Response> => {
    const collected = await pairings.collect(await readPairingId(request));
    if (!collected.ok) return textResponse("No approved pairing", 404);
    const { approver: approvedBy, key } = collected;

    const ownMachineNames = (await machinesTable.listOwnMachines(approvedBy.personId)).map((machine) => machine.machineName);
    if (ownMachineNames.length >= SERVER_LIMITS.maxMachinesPerPerson) {
      log.warn(`${approvedBy.displayName} already has ${SERVER_LIMITS.maxMachinesPerPerson} machines; not adding another`);
      return textResponse(`A person can have at most ${SERVER_LIMITS.maxMachinesPerPerson} machines`, 409);
    }
    // The name is cleaned up for identifiers and made unique among that person's machines.
    const machineName = pickUniqueName(toIdentifierName(collected.deviceName), ownMachineNames);
    await machinesTable.saveMachine({
      machineId: key.deviceId,
      machineName,
      ownerPersonId: approvedBy.personId,
      keyHash: hashSecret(key.secret),
      pairedAtMs: Date.now(),
    });
    log.event(`"${machineName}" confirmed and now belongs to ${approvedBy.displayName}`);
    await onMachinePaired(approvedBy.personId);
    return Response.json({ machineKey: formatDeviceKey(key), machineName } satisfies PairCollectResponse);
  };

  return { start, poll, approve, collect };
};
