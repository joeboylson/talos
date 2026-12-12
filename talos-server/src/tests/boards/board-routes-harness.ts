// Calling the board routes as a person signed in, a person on another site's
// page, or a machine by its key, over any boards table. The trust checks here
// run on the in-memory table in every `make test` (board-trust.test.ts) and on
// the emulator's in `make test-db` (board-routes.emulator-check.ts).
import { describe, expect, test } from "bun:test";
import type { BunRequest } from "bun";
import { BEARER_PREFIX } from "talos-shared";
import { createBoardRoutes } from "../../board-routes";
import type { BoardsTable } from "../../boards-table";
import type { Connections } from "../../connections";
import { createMachineRoutes } from "../../machine-routes";
import type { MachineRecord, MachinesTable } from "../../machines-table";
import { createRequestChecks } from "../../request-checks";
import { createDeviceKey, formatDeviceKey } from "../../talos-pairing";
import { hashSecret } from "../../utils/crypto";
import { OTHER_ORIGIN, TEST_ADDRESS, fakeSignInsTable, personIdOf, quietLog, testConfig, testRequest } from "../helpers/fakes";

export const JOE = 2;
const EVE = 3;
const joeKey = createDeviceKey();
const joeOtherKey = createDeviceKey();
const eveKey = createDeviceKey();
const machineOf = (key: ReturnType<typeof createDeviceKey>, machineName: string, owner: number): MachineRecord => ({ machineId: key.deviceId, machineName, ownerPersonId: personIdOf(owner), keyHash: hashSecret(key.secret), pairedAtMs: 0 });
const machines = [machineOf(joeKey, "work-mac", JOE), machineOf(joeOtherKey, "laptop", JOE), machineOf(eveKey, "spark", EVE)];
export const machinesTable = {
  findMachine: async (machineId: string) => machines.find((machine) => machine.machineId === machineId) ?? null,
  listOwnMachines: async (personId: string) => machines.filter((machine) => machine.ownerPersonId === personId),
} as unknown as MachinesTable;
export const checks = createRequestChecks(testConfig, fakeSignInsTable([JOE, EVE]).table);
export const machineRoutes = createMachineRoutes(machinesTable, checks, {} as Connections, quietLog);

export const T0_MS = Date.parse("2026-12-10T10:00:00.000Z");
export const setUpRoutes = (boardsTable: BoardsTable) => {
  const clock = { nowMs: T0_MS };
  const routes = createBoardRoutes(boardsTable, machinesTable, checks, machineRoutes.findMachineForRequest, quietLog, () => clock.nowMs);
  return { routes, clock };
};

export const WORKFLOW = `steps:
  write:
    worker: read
    next: [check]
  check:
    run: bun test
    next: [done]
`;

type Who = { githubId: number; origin?: string } | { key: ReturnType<typeof createDeviceKey> } | null;
export const requestAs = (who: Who, method: string, body: unknown, params: Record<string, string>): BunRequest => {
  if (who !== null && "key" in who) {
    const request = new Request("https://talos.test/x", { method, headers: { authorization: `${BEARER_PREFIX}${formatDeviceKey({ deviceId: who.key.deviceId, secret: who.key.secret })}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    return Object.assign(request, { params }) as unknown as BunRequest;
  }
  return testRequest({ method, githubId: who?.githubId ?? null, origin: who?.origin ?? "https://talos.test", body, params });
};
export const joe = { githubId: JOE };
const eve = { githubId: EVE };
export const joesMachine = { key: joeKey };
export const joesLaptop = { key: joeOtherKey };

export type Routes = ReturnType<typeof setUpRoutes>["routes"];
export const call = (handler: (request: BunRequest, clientAddress: string) => Promise<Response>, who: Who, { method = "POST", body, params = {} }: { method?: string; body?: unknown; params?: Record<string, string> } = {}) =>
  handler(requestAs(who, method, body, params), TEST_ADDRESS);
export const json = async (response: Response) => ({ status: response.status, body: (await response.json()) as Record<string, unknown> });

const boards = { count: 0 };
export const nextBoardNumber = (): number => ++boards.count;
export const makeBoard = async (routes: Routes, who: Who = joe) => {
  const name = `site-${nextBoardNumber()}`;
  const made = await call(routes.create, who, { body: { name, workflow: WORKFLOW } });
  expect(made.status).toBe(201);
  return name;
};

export const describeWhoMayUseABoard = (boardsTable: BoardsTable) =>
  describe("who may use a board", () => {
    const setUp = () => setUpRoutes(boardsTable);

    test("nobody signed in and an unknown key are turned away", async () => {
      const { routes } = setUp();
      expect((await call(routes.list, null, { method: "GET" })).status).toBe(401);
      expect((await call(routes.list, { key: createDeviceKey() }, { method: "GET" })).status).toBe(401);
    });

    test("a change from another site's page is turned away, even signed in", async () => {
      const { routes } = setUp();
      expect((await call(routes.create, { githubId: JOE, origin: OTHER_ORIGIN }, { body: { name: "x", workflow: WORKFLOW } })).status).toBe(401);
    });

    test("the owner's sign-in and their machines see the board; someone else's can't, even by name", async () => {
      const { routes } = setUp();
      const name = await makeBoard(routes);
      expect((await call(routes.show, joe, { method: "GET", params: { board: name } })).status).toBe(200);
      expect((await call(routes.show, joesMachine, { method: "GET", params: { board: name } })).status).toBe(200);
      expect(await json(await call(routes.show, eve, { method: "GET", params: { board: name } }))).toEqual({ status: 404, body: { code: "unknown-board", reason: "No such board" } });
      expect((await call(routes.addTask, { key: eveKey }, { body: { id: "T1", title: "x" }, params: { board: name } })).status).toBe(404);
      const eveBoards = (await json(await call(routes.list, eve, { method: "GET" }))).body as unknown as unknown[];
      expect(eveBoards).toEqual([]);
    });

    test("only a signed-in person ticks; only a machine takes and reports steps", async () => {
      const { routes } = setUp();
      const name = await makeBoard(routes);
      await call(routes.addTask, joe, { body: { id: "T1", title: "x" }, params: { board: name } });
      expect((await call(routes.tick, joesMachine, { body: { ticks: { R1: "y" } }, params: { board: name, task: "T1" } })).status).toBe(403);
      expect((await call(routes.give, joe, { params: { board: name, task: "T1" } })).status).toBe(403);
      expect((await call(routes.report, joe, { body: { report: {} }, params: { board: name, task: "T1" } })).status).toBe(403);
    });

    test("approvals come only from the owner signed in: a machine's key can't signal or release", async () => {
      const { routes } = setUp();
      const name = await makeBoard(routes);
      await call(routes.addTask, joe, { body: { id: "T1", title: "x" }, params: { board: name } });
      const params = { board: name, task: "T1" };
      expect((await call(routes.signal, joesMachine, { body: { name: "go-ahead" }, params })).status).toBe(403);
      expect((await call(routes.release, joesMachine, { body: { why: "ok" }, params })).status).toBe(403);
      expect((await call(routes.answer, joesMachine, { body: { answer: "yes" }, params: { board: name, question: "q1" } })).status).toBe(403);
      expect((await call(routes.signal, { githubId: JOE, origin: OTHER_ORIGIN }, { body: { name: "go-ahead" }, params })).status).toBe(401);
      expect((await call(routes.signal, joe, { body: { name: "go-ahead" }, params })).status).toBe(200);
    });
  });
