// What a save that clashes or can't fit does to the board routes' answer and
// log: a redone change logs once, and a row over DynamoDB's size is a refusal.
import { expect, test } from "bun:test";
import type { BunRequest } from "bun";
import { createBoardRoutes } from "../../board-routes";
import type { BoardsTable } from "../../boards-table";
import type { MachinesTable } from "../../machines-table";
import { createRequestChecks } from "../../request-checks";
import { TEST_ADDRESS, fakeBoardsTable, fakeSignInsTable, quietLog, testConfig, testRequest } from "../helpers/fakes";

const JOE = 2;
const machinesTable = { findMachine: async () => null, listOwnMachines: async () => [] } as unknown as MachinesTable;
const checks = createRequestChecks(testConfig, fakeSignInsTable([JOE]).table);
const WORKFLOW = "steps:\n  write:\n    worker: read\n    next: [done]\n";

const setUp = (wrap: (table: BoardsTable) => BoardsTable) => {
  const { table } = fakeBoardsTable();
  const events: string[] = [];
  const routes = createBoardRoutes(wrap(table), machinesTable, checks, async () => null, { ...quietLog, event: (line) => void events.push(line) });
  const call = async (handler: (request: BunRequest, address: string) => Promise<Response>, params: Record<string, string>, body: unknown) => {
    const response = await handler(testRequest({ method: "POST", githubId: JOE, body, params }), TEST_ADDRESS);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return { routes, call, events };
};

test("a change redone after a clash is logged once, after it's saved", async () => {
  const { routes, call, events } = setUp((table) => {
    let hasClashed = false;
    return {
      ...table,
      saveBoard: async (record, readVersion) => {
        if (hasClashed) return table.saveBoard(record, readVersion);
        hasClashed = true;
        // Another writer saves first: the row moves on a version, unchanged.
        const current = (await table.findBoard(record.boardId))!;
        await table.saveBoard(current, readVersion);
        return "clash";
      },
    };
  });
  expect((await call(routes.create, {}, { name: "site", workflow: WORKFLOW })).status).toBe(201);
  expect((await call(routes.addTask, { board: "site" }, { id: "T1", title: "x" })).status).toBe(201);
  expect(events.filter((line) => line.includes("added task T1"))).toHaveLength(1);
});

test("a board too big for its row is refused as full, not a server error, and nothing is logged", async () => {
  const { routes, call, events } = setUp((table) => ({ ...table, saveBoard: async () => "full" }));
  expect((await call(routes.create, {}, { name: "site", workflow: WORKFLOW })).status).toBe(201);
  const added = await call(routes.addTask, { board: "site" }, { id: "T1", title: "x" });
  expect(added).toMatchObject({ status: 400, body: { code: "board-full" } });
  expect(events.filter((line) => line.includes("added task"))).toEqual([]);
});
