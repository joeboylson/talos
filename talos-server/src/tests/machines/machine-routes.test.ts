import { describe, expect, test } from "bun:test";
import type { Connections } from "../../connections";
import { createDeviceKey, formatDeviceKey } from "../../talos-pairing";
import { createMachineRoutes } from "../../machine-routes";
import type { MachineRecord, MachinesTable } from "../../machines-table";
import { createRequestChecks } from "../../request-checks";
import { hashSecret } from "../../utils/crypto";
import { TEST_ADDRESS, fakeSignInsTable, personIdOf, quietLog, testConfig, testRequest } from "../helpers/fakes";
import { SERVER_LIMITS } from "../../limits";

const JOE = 2;
const EVE = 3;
const joeKey = createDeviceKey();
const DYNAMO_MAX_KEY_BYTES = 2048;

// isRemovedMidRename: Joe's machine is removed after the rename has read it.
const setUp = ({ isRemovedMidRename = false } = {}) => {
  const machines: MachineRecord[] = [
    { machineId: joeKey.deviceId, machineName: "work-mac", ownerPersonId: personIdOf(JOE), keyHash: hashSecret(joeKey.secret), pairedAtMs: 0 },
    { machineId: "eve-1", machineName: "spark", ownerPersonId: personIdOf(EVE), keyHash: "h", pairedAtMs: 0 },
  ];
  const changes: string[] = [];
  const table = {
    findMachine: async (machineId: string) => {
      // As DynamoDB does: a key over its size limit throws instead of finding nothing.
      if (machineId.length > DYNAMO_MAX_KEY_BYTES) throw new Error("key too large");
      return machines.find((machine) => machine.machineId === machineId) ?? null;
    },
    listOwnMachines: async (personId: string) => (isRemovedMidRename && machines.splice(0, 1), machines.filter((machine) => machine.ownerPersonId === personId)),
    removeMachine: async (machineId: string) => void changes.push(`removed ${machineId}`),
    renameMachine: async (machineId: string, machineName: string) => {
      const isThere = machines.some((machine) => machine.machineId === machineId);
      if (isThere) changes.push(`renamed ${machineId} to ${machineName}`);
      return isThere;
    },
  } as unknown as MachinesTable;
  const connections = {
    disconnectMachine: () => {},
    renameConnectedMachine: () => {},
    sendFolderRename: (machineId: string) => (changes.push(`folder rename sent to ${machineId}`), true),
    sendMachineListToPages: async () => {},
  } as unknown as Connections;
  const checks = createRequestChecks(testConfig, fakeSignInsTable([JOE, EVE]).table);
  return { routes: createMachineRoutes(table, checks, connections, quietLog), changes };
};

const bearer = (machineId: string, secret: string) =>
  new Request("https://talos.test", { headers: { authorization: `Bearer ${formatDeviceKey({ deviceId: machineId, secret })}` } });

describe("machine keys", () => {
  test("a key with its own secret finds its machine", async () => {
    expect(await setUp().routes.findMachineForRequest(bearer(joeKey.deviceId, joeKey.secret), TEST_ADDRESS)).toMatchObject({ machineName: "work-mac" });
  });

  test("a known machine id with the wrong secret gets nothing", async () => {
    expect(await setUp().routes.findMachineForRequest(bearer(joeKey.deviceId, "not-the-secret"), TEST_ADDRESS)).toBeNull();
  });

  test("an address past its limit of unknown keys is turned away without a read; other addresses aren't", async () => {
    const { routes } = setUp();
    const { maxAttempts } = SERVER_LIMITS.machineKeyFailures;
    const guesses = Array.from({ length: maxAttempts }, () => routes.check(bearer("made-up", "guess"), TEST_ADDRESS));
    expect(new Set((await Promise.all(guesses)).map(({ status }) => status))).toEqual(new Set([401]));
    expect((await routes.check(bearer(joeKey.deviceId, joeKey.secret), TEST_ADDRESS)).status).toBe(429);
    expect((await routes.check(bearer(joeKey.deviceId, joeKey.secret), "198.51.100.1")).status).toBe(200);
  });

  test("a huge made-up machine id is turned down, not a server error, and counts toward the limit", async () => {
    const { routes } = setUp();
    const hugeId = "a".repeat(3000);
    const { maxAttempts } = SERVER_LIMITS.machineKeyFailures;
    const guesses = Array.from({ length: maxAttempts }, () => routes.check(bearer(hugeId, "guess"), TEST_ADDRESS));
    expect(new Set((await Promise.all(guesses)).map(({ status }) => status))).toEqual(new Set([401]));
    expect((await routes.check(bearer(hugeId, "guess"), TEST_ADDRESS)).status).toBe(429);
  });
});

describe("someone else's machine", () => {
  const joesMachine = { machineId: joeKey.deviceId, folderName: "talos" };

  test.each(["remove", "rename", "renameFolder"] as const)("Eve can't %s on Joe's machine", async (route) => {
    const { routes, changes } = setUp();
    const response = await routes[route](testRequest({ method: "PATCH", githubId: EVE, params: joesMachine, body: { name: "mine-now" } }));
    expect(response.status).toBe(404);
    expect(changes).toEqual([]);
  });

  test.each(["remove", "rename", "renameFolder"] as const)("Joe can %s on his own machine", async (route) => {
    const { routes, changes } = setUp();
    const response = await routes[route](testRequest({ method: "PATCH", githubId: JOE, params: joesMachine, body: { name: "home-mac" } }));
    expect(response.status).toBeLessThan(300);
    expect(changes.length).toBe(1);
  });

  test("a folder name that isn't valid is turned down, not sent", async () => {
    const { routes, changes } = setUp();
    const response = await routes.renameFolder(testRequest({ method: "PATCH", githubId: JOE, params: { ...joesMachine, folderName: "../etc" }, body: { name: "home" } }));
    expect(response.status).toBe(400);
    expect(changes).toEqual([]);
  });

  test("a machine removed while it was being renamed stays removed", async () => {
    const { routes, changes } = setUp({ isRemovedMidRename: true });
    const response = await routes.rename(testRequest({ method: "PATCH", githubId: JOE, params: joesMachine, body: { name: "home-mac" } }));
    expect(response.status).toBe(404);
    expect(changes).toEqual([]);
  });

  test("a new machine name can be as long as a paired one's, and no longer", async () => {
    const { routes } = setUp();
    const renameTo = (name: string) => routes.rename(testRequest({ method: "PATCH", githubId: JOE, params: joesMachine, body: { name } }));
    expect((await renameTo("a".repeat(SERVER_LIMITS.maxMachineNameLength))).status).toBe(200);
    expect((await renameTo("a".repeat(SERVER_LIMITS.maxMachineNameLength + 1))).status).toBe(400);
  });

  test("a new name only has to be unique among the owner's own machines", async () => {
    const { routes } = setUp();
    const response = await routes.rename(testRequest({ method: "PATCH", githubId: JOE, params: joesMachine, body: { name: "spark" } }));
    expect(await response.json()).toEqual({ name: "spark" });
  });
});
