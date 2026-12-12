// The board routes against the AWS emulator's boards table: sign-ins and
// machine keys, ownership, refusals, the version clash and claim expiry. Run
// with `make test-db` (not named *.test.ts: a plain `bun test` has no emulator).
import { describe, expect, test } from "bun:test";
import { MANAGER_TOKEN_HEADER } from "talos-shared";
import { createBoardRoutes } from "../../board-routes";
import { createBoardsTable, type BoardsTable } from "../../boards-table";
import { buildTableName, createDocumentClient, createEmulatorTables } from "../../dynamo";
import { hashSecret } from "../../utils/crypto";
import { TEST_ADDRESS, personIdOf, quietLog } from "../helpers/fakes";
import { JOE, T0_MS, WORKFLOW, call, checks, describeWhoMayUseABoard, joe, joesLaptop, joesMachine, json, machineRoutes, machinesTable, makeBoard, nextBoardNumber, requestAs, setUpRoutes } from "./board-routes-harness";

const TABLE_PREFIX = `test-boards-${Date.now()}-`;
await createEmulatorTables(TABLE_PREFIX, quietLog);
const realTable = createBoardsTable(createDocumentClient(true), buildTableName(TABLE_PREFIX, "boards"));
const setUp = (boardsTable: BoardsTable = realTable) => setUpRoutes(boardsTable);

describeWhoMayUseABoard(realTable);

describe("what a board refuses", () => {
  test("a bad name, a name taken, and a workflow with a repeated key", async () => {
    const { routes } = setUp();
    const name = await makeBoard(routes);
    expect((await json(await call(routes.create, joe, { body: { name: "Not A Name", workflow: WORKFLOW } }))).body.code).toBe("invalid");
    expect(await json(await call(routes.create, joe, { body: { name, workflow: WORKFLOW } }))).toMatchObject({ status: 409, body: { code: "name-taken" } });
    const repeated = await json(await call(routes.create, joe, { body: { name: "other", workflow: `${WORKFLOW}  check:\n    run: x\n    next: [done]\n` } }));
    expect(repeated).toMatchObject({ status: 400, body: { code: "bad-workflow", reason: expect.stringContaining("steps: check appears twice") } });
  });

  test("the board's own refusals come back with their codes", async () => {
    const { routes } = setUp();
    const name = await makeBoard(routes);
    const params = { board: name };
    expect(await json(await call(routes.addTask, joe, { body: { id: "T1", title: "look in /Users/joe/site" }, params }))).toMatchObject({ status: 400, body: { code: "machine-path" } });
    expect(await json(await call(routes.addTask, joe, { body: { title: "no id" }, params }))).toMatchObject({ status: 400, body: { code: "invalid" } });
    expect(await json(await call(routes.signal, joe, { body: { name: "go" }, params: { ...params, task: "T9" } }))).toMatchObject({ status: 404, body: { code: "unknown-task" } });
    expect((await call(routes.addTask, joe, { body: { id: "T1", title: "x" }, params })).status).toBe(201);
    expect(await json(await call(routes.addTask, joe, { body: { id: "T1", title: "x" }, params }))).toMatchObject({ status: 409, body: { code: "duplicate-id" } });
    expect(await json(await call(routes.release, joe, { body: { why: "ok" }, params: { ...params, task: "T1" } }))).toMatchObject({ status: 409, body: { code: "not-held" } });
  });
});

describe("two writers at once", () => {
  test("adds at the same moment all land", async () => {
    const { routes } = setUp();
    const name = await makeBoard(routes);
    const ids = ["A", "B", "C", "D", "E"];
    const added = await Promise.all(ids.map((id) => call(routes.addTask, joe, { body: { id, title: id }, params: { board: name } })));
    expect(added.map((response) => response.status)).toEqual(ids.map(() => 201));
    const view = (await json(await call(routes.show, joe, { method: "GET", params: { board: name } }))).body as { tasks: { id: string }[] };
    expect(view.tasks.map((task) => task.id).sort()).toEqual(ids);
  });

  test("a save that lost to another writer reads the board again and redoes its change", async () => {
    const { routes: plain } = setUp();
    const name = await makeBoard(plain);
    let hasCutIn = false;
    let saves = 0;
    // Just before the first save lands, another writer adds task X.
    const cuttingIn: BoardsTable = {
      ...realTable,
      saveBoard: async (record, readVersion) => {
        saves += 1;
        if (!hasCutIn) {
          hasCutIn = true;
          expect((await call(plain.addTask, joe, { body: { id: "X", title: "cut in" }, params: { board: name } })).status).toBe(201);
        }
        return realTable.saveBoard(record, readVersion);
      },
    };
    const { routes } = setUp(cuttingIn);
    expect((await call(routes.addTask, joe, { body: { id: "Y", title: "mine" }, params: { board: name } })).status).toBe(201);
    expect(saves).toBe(2);
    const view = (await json(await call(plain.show, joe, { method: "GET", params: { board: name } }))).body as { tasks: { id: string }[] };
    expect(view.tasks.map((task) => task.id)).toEqual(["X", "Y"]);
  });
});

describe("a full board", () => {
  test("a row over DynamoDB's item size is refused as full, and the board is kept as it was", async () => {
    const { routes } = setUp();
    const name = await makeBoard(routes);
    const record = (await realTable.listOwnBoards(personIdOf(JOE))).find((each) => each.boardName === name)!;
    const tooBig = { ...record, boardJson: "x".repeat(500 * 1024) };
    expect(await realTable.saveBoard(tooBig, record.version)).toBe("full");
    expect((await realTable.findBoard(record.boardId))?.boardJson).toBe(record.boardJson);
  });
});

describe("claims", () => {
  test("a machine hands a claim back at once; a free wait counts no try, and only the claimer can", async () => {
    const { routes } = setUp();
    const name = await makeBoard(routes);
    const params = { board: name, task: "T1" };
    await call(routes.addTask, joe, { body: { id: "T1", title: "x" }, params: { board: name } });
    expect((await call(routes.give, joesMachine, { params })).status).toBe(200);
    expect(await json(await call(routes.handBack, joesLaptop, { body: { why: "no room", countsAsTry: false }, params }))).toMatchObject({ status: 409, body: { code: "not-claimer" } });
    expect((await call(routes.handBack, joesMachine, { body: { why: "no room" }, params })).status).toBe(400);
    expect(await json(await call(routes.handBack, joesMachine, { body: { why: "no account has room", countsAsTry: false }, params }))).toEqual({ status: 200, body: { id: "T1", step: "write" } });
    expect((await call(routes.give, joesLaptop, { params })).status).toBe(200);
    expect((await call(routes.handBack, joe, { body: { why: "x", countsAsTry: false }, params })).status).toBe(403);
  });

  test("a step given to one machine is closed to another until its claim runs out", async () => {
    const { routes, clock } = setUp();
    const name = await makeBoard(routes);
    const params = { board: name, task: "T1" };
    await call(routes.addTask, joe, { body: { id: "T1", title: "x" }, params: { board: name } });
    const given = await json(await call(routes.give, joesMachine, { params }));
    expect(given).toMatchObject({ status: 200, body: { kind: "worker", can: "read" } });
    expect(await json(await call(routes.give, joesLaptop, { params }))).toMatchObject({ status: 409, body: { code: "claimed" } });
    const view = (await json(await call(routes.show, joe, { method: "GET", params: { board: name } }))).body as { tasks: { claimedBy?: string }[] };
    expect(view.tasks[0]?.claimedBy).toBe("work-mac");

    clock.nowMs += 31 * 60_000;
    expect(await json(await call(routes.give, joesLaptop, { params }))).toMatchObject({ status: 200, body: { kind: "worker" } });
    const late = { ...(given.body.assignment as object), status: "completed", executionPeriod: { start: "x", end: "y" }, output: [{ type: { text: "summary" }, valueString: "late" }] };
    expect(await json(await call(routes.report, joesMachine, { body: { report: late }, params }))).toMatchObject({ status: 409, body: { code: "not-claimer" } });
  });

  test("a command step's report moves the task, and what's next shows it", async () => {
    const { routes } = setUp();
    const name = await makeBoard(routes);
    const params = { board: name, task: "T1" };
    await call(routes.addTask, joe, { body: { id: "T1", title: "x" }, params: { board: name } });
    const given = await json(await call(routes.give, joesMachine, { params }));
    const report = { ...(given.body.assignment as object), status: "completed", executionPeriod: { start: "x", end: "y" }, output: [{ type: { text: "summary" }, valueString: "read it" }] };
    expect(await json(await call(routes.report, joesMachine, { body: { report }, params }))).toEqual({ status: 200, body: { step: "check", questions: [] } });
    const next = (await json(await call(routes.next, joesMachine, { body: { scope: { steps: ["check"] } }, params: { board: name } }))).body as unknown as { id: string; how: { kind: string } }[];
    expect(next).toEqual([expect.objectContaining({ id: "T1", how: { kind: "run", command: "bun test" } })]);
    expect((await json(await call(routes.give, joesMachine, { params }))).body).toMatchObject({ kind: "run", command: "bun test" });
    expect(await json(await call(routes.report, joesMachine, { body: { passed: true, output: "2 pass" }, params }))).toEqual({ status: 200, body: { step: "done", questions: [] } });
  });
});

describe("deadlines", () => {
  test("the sweep holds a wait past its deadline and tells the owner; it never approves", async () => {
    const events: string[] = [];
    const clock = { nowMs: T0_MS };
    const routes = createBoardRoutes(realTable, machinesTable, checks, machineRoutes.findMachineForRequest, { ...quietLog, event: (line: string) => events.push(line) }, () => clock.nowMs);
    const name = `waits-${nextBoardNumber()}`;
    expect((await call(routes.create, joe, { body: { name, workflow: "steps:\n  approve:\n    wait: go-ahead\n    deadline: 2h\n    next: [done]\n" } })).status).toBe(201);
    await call(routes.addTask, joe, { body: { id: "T1", title: "Send the reply" }, params: { board: name } });
    clock.nowMs += 3 * 3_600_000;
    await routes.sweepBoards();
    const view = (await json(await call(routes.show, joe, { method: "GET", params: { board: name } }))).body as { tasks: { step: string; heldBecause?: string }[] };
    expect(view.tasks[0]).toMatchObject({ step: "approve", heldBecause: expect.stringContaining("past its 2h deadline") });
    expect(events.filter((line) => line.startsWith(`notice to ${personIdOf(JOE)}: T1 on board ${name} is held`))).toHaveLength(1);
    await routes.sweepBoards();
    expect(events.filter((line) => line.includes(`board ${name} is held`))).toHaveLength(1);
  });
});

describe("managers, kept on the board's row", () => {
  test("a manager's settings, its token, its steps and its report's questions are saved and read back; a token for one manager doesn't work as another", async () => {
    const { routes } = setUp();
    const name = await makeBoard(routes);
    await call(routes.addTask, joe, { body: { id: "T1", title: "x" }, params: { board: name } });
    const managerName = `m-${nextBoardNumber()}`;
    expect((await call(routes.managers.add, joe, { body: { name: managerName, board: name, workers: false } })).status).toBe(201);
    const token = (await json(await call(routes.managers.start, joesMachine, { params: { manager: managerName }, body: { sessionId: "s-1" } }))).body.token as string;
    const asManager = (path: Record<string, string>, body?: unknown) => {
      const request = requestAs(joesMachine, "POST", body, path);
      request.headers.set(MANAGER_TOKEN_HEADER, token);
      return request;
    };
    const claimed = await json(await routes.managers.claim(asManager({ manager: managerName, task: "T1" }), TEST_ADDRESS));
    expect(claimed).toMatchObject({ status: 200, body: { kind: "worker" } });
    const assignment = claimed.body.assignment as { executionPeriod: { start: string } };
    const report = { ...assignment, status: "completed", executionPeriod: { start: assignment.executionPeriod.start, end: "y" }, output: [{ type: { text: "summary" }, valueString: "read it" }, { type: { text: "note" }, valueString: "question: blocks shipping: ok to ship?" }] };
    expect((await routes.managers.report(asManager({ manager: managerName, task: "T1" }, { report }), TEST_ADDRESS)).status).toBe(200);
    expect((await routes.managers.next(asManager({ manager: "someone-else" }), TEST_ADDRESS)).status).toBe(403);

    const saved = (await realTable.listOwnBoards(personIdOf(JOE))).find((record) => record.boardName === name)!;
    expect(JSON.parse(saved.managersJson ?? "[]")).toEqual([expect.objectContaining({ name: managerName, stepsDone: 1, refusals: 1, tokenHash: hashSecret(token), sessionId: "s-1" })]);
    expect(JSON.parse(saved.questionsJson ?? "[]")).toEqual([expect.objectContaining({ id: "q1", task: "T1", blocksShipping: true, from: `manager:${managerName}` })]);
    const view = (await json(await call(routes.show, joe, { method: "GET", params: { board: name } }))).body as { tasks: { waitingFor: string[] }[] };
    expect(view.tasks[0]?.waitingFor).toEqual([expect.stringContaining("q1 blocks shipping")]);
  });
});
