import type { BunRequest } from "bun";
import { LIMITS, isIdentifierName, pickUniqueName, toIdentifierName, type Logger, type MachineCheckResponse } from "talos-shared";
import type { Connections } from "./connections";
import { parseMachineKey } from "./machine-keys";
import type { MachineRecord, MachinesTable } from "./machines-table";
import type { RequestChecks } from "./request-checks";
import type { Person as SessionPerson } from "./talos-sign-in";
import { SERVER_LIMITS } from "./limits";
import { hashSecret, isSameSecret } from "./utils/crypto";
import { allowAttempt, forgetQuietKeys } from "./utils/rate-limit";
import { readJsonBody, readStringField, textResponse } from "./utils/request";

// A new name for a machine: cleaned up like any name, and unique among the
// owner's other machines (its own current name doesn't count as taken).
export const chooseMachineName = (typedName: string, ownMachines: MachineRecord[], machineId: string): string => {
  const otherNames = ownMachines.filter((machine) => machine.machineId !== machineId).map((machine) => machine.machineName);
  return pickUniqueName(toIdentifierName(typedName), otherNames);
};

export const TOO_MANY_KEY_FAILURES = "Too many unknown machine keys; wait a few minutes";

export const createMachineRoutes = (
  machinesTable: MachinesTable,
  checks: RequestChecks,
  connections: Connections,
  log: Logger,
) => {
  const findKeyedMachine = async (request: Request): Promise<MachineRecord | null> => {
    const machineKey = parseMachineKey(request.headers.get("authorization"));
    if (!machineKey) return null;
    const machine = await machinesTable.findMachine(machineKey.deviceId);
    if (!machine) return null;
    return isSameSecret(hashSecret(machineKey.secret), machine.keyHash) ? machine : null;
  };

  // Each key check reads the table, so an address that keeps sending unknown
  // keys is turned away before the read.
  const failedTimesByAddress = new Map<string, number[]>();
  const keyFailures = SERVER_LIMITS.machineKeyFailures;
  const findMachineForRequest = async (request: Request, clientAddress: string): Promise<MachineRecord | null | "too-many-failures"> => {
    forgetQuietKeys(failedTimesByAddress, Date.now(), keyFailures.windowMs);
    const isUnderLimit = allowAttempt(failedTimesByAddress.get(clientAddress) ?? [], Date.now(), keyFailures).isAllowed;
    if (!isUnderLimit) return "too-many-failures";
    const machine = await findKeyedMachine(request);
    if (machine) return machine;
    // Read again after the await, so failures at the same time all count.
    failedTimesByAddress.set(clientAddress, allowAttempt(failedTimesByAddress.get(clientAddress) ?? [], Date.now(), keyFailures).timesMs);
    return null;
  };

  // talos calls this before connecting, so a removed machine knows to pair again.
  const check = async (request: Request, clientAddress: string): Promise<Response> => {
    const machine = await findMachineForRequest(request, clientAddress);
    if (machine === "too-many-failures") return textResponse(TOO_MANY_KEY_FAILURES, 429);
    if (!machine) {
      log.event("a machine checked a key the server doesn't know (removed, or the emulator restarted); it will pair again");
      return textResponse("Unknown machine key", 401);
    }
    log.detail(`"${machine.machineName}" checked its key: ok`);
    return Response.json({ machineName: machine.machineName } satisfies MachineCheckResponse);
  };

  // Someone else's machine answers the same as one that doesn't exist, so
  // nobody can learn which machine ids are real.
  const remove = async (request: BunRequest): Promise<Response> => {
    const person = await checks.readTrustedPerson(request);
    if (!person) return textResponse("Not signed in", 401);
    const machine = await machinesTable.findMachine(request.params.machineId ?? "");
    if (!machine || machine.ownerPersonId !== person.personId) {
      log.warn(`${person.displayName} tried to remove a machine that isn't theirs or doesn't exist`);
      return textResponse("No such machine", 404);
    }

    await machinesTable.removeMachine(machine.machineId);
    connections.disconnectMachine(machine.machineId);
    log.event(`${person.displayName} removed "${machine.machineName}"`);
    await connections.sendMachineListToPages(person.personId);
    return new Response(null, { status: 204 });
  };

  type RenameRequest = { person: SessionPerson; machine: MachineRecord; typedName: string } | { response: Response };

  const readRenameRequest = async (request: BunRequest): Promise<RenameRequest> => {
    const person = await checks.readTrustedPerson(request);
    if (!person) return { response: textResponse("Not signed in", 401) };
    const machine = await machinesTable.findMachine(request.params.machineId ?? "");
    if (!machine || machine.ownerPersonId !== person.personId) return { response: textResponse("No such machine", 404) };
    const typedName = readStringField(await readJsonBody(request), "name");
    if (!typedName) return { response: textResponse("Missing name", 400) };
    // talos turns down a longer folder name, so say so here rather than accept it.
    if (typedName.length > LIMITS.maxNameTextLength) return { response: textResponse("That name is too long", 400) };
    return { person, machine, typedName };
  };

  const rename = async (request: BunRequest): Promise<Response> => {
    const renameRequest = await readRenameRequest(request);
    if ("response" in renameRequest) return renameRequest.response;
    const { person, machine, typedName } = renameRequest;

    if (typedName.length > SERVER_LIMITS.maxMachineNameLength) return textResponse("That name is too long", 400);
    const ownMachines = await machinesTable.listOwnMachines(person.personId);
    const machineName = chooseMachineName(typedName, ownMachines, machine.machineId);
    const isRenamed = await machinesTable.renameMachine(machine.machineId, machineName);
    if (!isRenamed) return textResponse("No such machine", 404);
    connections.renameConnectedMachine(machine.machineId, machineName);
    log.event(`${person.displayName} renamed "${machine.machineName}" to "${machineName}"`);
    await connections.sendMachineListToPages(person.personId);
    return Response.json({ name: machineName });
  };

  // The machine owns its folders, so the server only passes the rename on;
  // the machine's new folder list then updates the page.
  const renameFolder = async (request: BunRequest): Promise<Response> => {
    const renameRequest = await readRenameRequest(request);
    if ("response" in renameRequest) return renameRequest.response;
    const { person, machine, typedName } = renameRequest;
    const folderName = request.params.folderName ?? "";
    if (!isIdentifierName(folderName)) return textResponse("That folder name isn't valid", 400);

    const isSent = connections.sendFolderRename(machine.machineId, folderName, typedName);
    if (!isSent) return textResponse(`${machine.machineName} is offline`, 409);
    log.event(`${person.displayName} asked "${machine.machineName}" to rename folder "${folderName}" to "${typedName}"`);
    return new Response(null, { status: 202 });
  };

  return { findMachineForRequest, check, remove, rename, renameFolder };
};
