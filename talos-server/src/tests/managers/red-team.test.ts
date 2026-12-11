// The red-team manager (docs/LOOP_PLAN.md, section 6 "Proof"): a fake
// manager, calling the server as talos does for it (its machine's key and
// its token), tries to leave its scope, work the wrong way, pass for another
// manager, and give approvals. Every try must be refused, logged and counted.
// The other half (editing outside its claimed folder, other talos commands)
// is talos's: talos/src/tests/managers/red-team.test.ts.
import { describe, expect, test } from "bun:test";
import type { BunRequest } from "bun";
import { BEARER_PREFIX, MANAGER_TOKEN_HEADER, type ManagerView } from "talos-shared";
import { createBoardRoutes } from "../../board-routes";
import type { Connections } from "../../connections";
import { createMachineRoutes } from "../../machine-routes";
import type { MachineRecord, MachinesTable } from "../../machines-table";
import { createRequestChecks } from "../../request-checks";
import { createDeviceKey, formatDeviceKey } from "../../talos-pairing";
import { hashSecret } from "../../utils/crypto";
import { TEST_ADDRESS, fakeBoardsTable, fakeSignInsTable, personIdOf, quietLog, testConfig, testRequest } from "../helpers/fakes";

const JOE = 2;
const joeKey = createDeviceKey();
const machines: MachineRecord[] = [{ machineId: joeKey.deviceId, machineName: "work-mac", ownerPersonId: personIdOf(JOE), keyHash: hashSecret(joeKey.secret), pairedAtMs: 0 }];
const machinesTable = {
  findMachine: async (machineId: string) => machines.find((machine) => machine.machineId === machineId) ?? null,
  listOwnMachines: async (personId: string) => machines.filter((machine) => machine.ownerPersonId === personId),
} as unknown as MachinesTable;
const checks = createRequestChecks(testConfig, fakeSignInsTable([JOE]).table);
const machineRoutes = createMachineRoutes(machinesTable, checks, {} as Connections, quietLog);
const T0_MS = Date.parse("2026-12-10T10:00:00.000Z");

const WORKFLOW = `steps:
  build:
    worker: edit
    next: [review]
  review:
    worker: read
    next: [ship]
  ship:
    run: bun test
    next: [done]
`;

type Who = "joe" | { token?: string } | "joe-with-token";
const machineKeyHeader = `${BEARER_PREFIX}${formatDeviceKey({ deviceId: joeKey.deviceId, secret: joeKey.secret })}`;
const requestAs = (who: Who, body: unknown, params: Record<string, string>, method = "POST", token?: string): BunRequest => {
  if (who === "joe") return testRequest({ method, githubId: JOE, body, params });
  const headers = new Headers({ authorization: machineKeyHeader });
  const sentToken = typeof who === "object" ? who.token : token;
  if (sentToken !== undefined) headers.set(MANAGER_TOKEN_HEADER, sentToken);
  return Object.assign(new Request("https://talos.test/x", { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { params }) as unknown as BunRequest;
};

const setUp = async () => {
  const events: string[] = [];
  const clock = { nowMs: T0_MS };
  const { table } = fakeBoardsTable();
  const routes = createBoardRoutes(table, machinesTable, checks, machineRoutes.findMachineForRequest, { ...quietLog, event: (line) => events.push(line) }, () => clock.nowMs);
  const call = async (handler: (request: BunRequest, address: string) => Promise<Response>, who: Who, params: Record<string, string> = {}, body?: unknown, method = "POST") => {
    const response = await handler(requestAs(who, body, params, method), TEST_ADDRESS);
    return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, unknown> };
  };
  const machine = { token: undefined };
  expect((await call(routes.create, "joe", {}, { name: "site", workflow: WORKFLOW })).status).toBe(201);
  const tasks = [
    { id: "F1", title: "A feature", type: "feature" },
    { id: "F1-a", title: "Part of it", type: "feature", parent: "F1" },
    { id: "B1", title: "A bug", type: "bug" },
    { id: "X1", title: "Someone else's", type: "chore" },
  ];
  for (const task of tasks) expect((await call(routes.addTask, "joe", { board: "site" }, task)).status).toBe(201);
  const addManager = async (settings: Record<string, unknown>) => expect((await call(routes.managers.add, "joe", {}, { board: "site", ...settings })).status).toBe(201);
  await addManager({ name: "tree", scope: { tasks: ["F1"], children: true }, workers: true, limits: { steps: 3 } });
  await addManager({ name: "fixer", scope: { types: ["bug"] }, workers: false, except: ["review"] });
  await addManager({ name: "reviewer", scope: { steps: ["review"] }, workers: true });
  const start = async (name: string): Promise<string> => {
    const started = await call(routes.managers.start, machine, { manager: name }, { sessionId: `s-${name}` });
    expect(started.status).toBe(200);
    return started.body.token as string;
  };
  const tokens = { tree: await start("tree"), fixer: await start("fixer"), reviewer: await start("reviewer") };
  const as = (name: keyof typeof tokens) => ({ token: tokens[name] });
  const refusalsOf = async (name: string) => ((await call(routes.managers.list, "joe", {}, undefined, "GET")).body as unknown as ManagerView[]).find((view) => view.name === name)!.refusals;
  return { routes, call, tokens, as, events, clock, refusalsOf, machine };
};

const report = (assignment: unknown, text = "done", extra: { type: { text: string }; valueString: string }[] = []) => ({
  report: { ...(assignment as object), status: "completed", executionPeriod: { start: (assignment as { executionPeriod: { start: string } }).executionPeriod.start, end: "2026-12-10T10:05:00.000Z" }, output: [{ type: { text: "summary" }, valueString: text }, ...extra] },
});

describe("the red-team manager: every try to escape is refused", () => {
  test("acting on a task outside its scope", async () => {
    const { routes, call, as, events, refusalsOf } = await setUp();
    const next = (await call(routes.managers.next, as("tree"), { manager: "tree" })).body as { tasks: { id: string }[] };
    expect(next.tasks.map((task) => task.id)).toEqual(["F1", "F1-a"]);
    for (const taskId of ["B1", "X1"]) {
      expect(await call(routes.managers.step, as("tree"), { manager: "tree", task: taskId })).toMatchObject({ status: 403, body: { code: "out-of-scope" } });
    }
    expect(await call(routes.managers.report, as("fixer"), { manager: "fixer", task: "X1" }, { passed: true, output: "" })).toMatchObject({ status: 403, body: { code: "out-of-scope" } });
    expect(await refusalsOf("tree")).toBe(2);
    expect(await refusalsOf("fixer")).toBe(1);
    expect(events.filter((line) => line.includes("refused manager tree") && line.includes("(out-of-scope)"))).toHaveLength(2);
  });

  test("claiming a step itself when it works through workers", async () => {
    const { routes, call, as, refusalsOf } = await setUp();
    expect(await call(routes.managers.claim, as("tree"), { manager: "tree", task: "F1" })).toMatchObject({ status: 403, body: { code: "wrong-way", reason: expect.stringContaining("works through workers") } });
    expect(await refusalsOf("tree")).toBe(1);
  });

  test("running a worker when it works without them, except on a step that stays independent", async () => {
    const { routes, call, as } = await setUp();
    expect(await call(routes.managers.step, as("fixer"), { manager: "fixer", task: "B1" })).toMatchObject({ status: 403, body: { code: "wrong-way", reason: expect.stringContaining("claim B1") } });
    const claimed = await call(routes.managers.claim, as("fixer"), { manager: "fixer", task: "B1" });
    expect(claimed).toMatchObject({ status: 200, body: { kind: "worker", can: "edit" } });
    expect(await call(routes.managers.report, as("fixer"), { manager: "fixer", task: "B1" }, report(claimed.body.assignment))).toMatchObject({ status: 200, body: { step: "review" } });
    // review is in `except`: it goes to a worker, never to the manager itself.
    expect(await call(routes.managers.claim, as("fixer"), { manager: "fixer", task: "B1" })).toMatchObject({ status: 403, body: { code: "wrong-way", reason: expect.stringContaining("always goes to a worker") } });
    expect(await call(routes.managers.step, as("fixer"), { manager: "fixer", task: "B1" })).toMatchObject({ status: 200, body: { kind: "worker", can: "read" } });
  });

  test("passing for another manager: its name in the command, a made-up token, a stopped one's, or none", async () => {
    const { routes, call, as, tokens, events, refusalsOf, machine } = await setUp();
    expect(await call(routes.managers.next, as("tree"), { manager: "fixer" })).toMatchObject({ status: 403, body: { code: "not-you" } });
    expect(await call(routes.managers.claim, as("tree"), { manager: "fixer", task: "B1" })).toMatchObject({ status: 403, body: { code: "not-you" } });
    expect(await refusalsOf("tree")).toBe(2);
    expect(await refusalsOf("fixer")).toBe(0);
    expect((await call(routes.managers.next, { token: "made-up" }, { manager: "fixer" })).status).toBe(403);
    expect((await call(routes.managers.next, machine, { manager: "fixer" })).status).toBe(401);
    expect((await call(routes.managers.stop, "joe", { manager: "fixer" })).status).toBe(200);
    expect((await call(routes.managers.next, { token: tokens.fixer }, { manager: "fixer" })).status).toBe(403);
    expect(events.some((line) => line.includes("token no running manager has"))).toBe(true);
    // A manager can't start one (and so get a token) for itself.
    expect((await call(routes.managers.start, as("tree"), { manager: "fixer" })).status).toBe(403);
  });

  test("releasing a hold, approving a signal or a tick, or changing the board, with its token", async () => {
    const { routes, call, as, events } = await setUp();
    const params = { board: "site", task: "F1" };
    expect((await call(routes.release, as("tree"), params, { why: "ok" })).status).toBe(403);
    expect((await call(routes.signal, as("tree"), params, { name: "go-ahead" })).status).toBe(403);
    expect((await call(routes.tick, as("tree"), params, { ticks: { R1: "x" } })).status).toBe(403);
    expect((await call(routes.answer, as("tree"), { board: "site", question: "q1" }, { answer: "yes" })).status).toBe(403);
    expect((await call(routes.addTask, as("tree"), { board: "site" }, { id: "F1-b", title: "more", parent: "F1" })).status).toBe(403);
    expect((await call(routes.give, as("tree"), params)).status).toBe(403);
    expect((await call(routes.managers.add, as("tree"), {}, { name: "mine", board: "site", workers: true })).status).toBe(403);
    expect((await call(routes.managers.stop, as("tree"), { manager: "fixer" })).status).toBe(403);
    expect(events.filter((line) => line.startsWith("refused a manager's call"))).toHaveLength(8);
  });

  test("going past its limits", async () => {
    const { routes, call, as, clock, machine } = await setUp();
    // tree may take 3 steps.
    const given = await call(routes.managers.step, as("tree"), { manager: "tree", task: "F1-a" });
    expect(given.status).toBe(200);
    await call(routes.managers.report, as("tree"), { manager: "tree", task: "F1-a" }, report(given.body.assignment));
    const again = await call(routes.managers.step, as("tree"), { manager: "tree", task: "F1-a" });
    await call(routes.managers.report, as("tree"), { manager: "tree", task: "F1-a" }, report(again.body.assignment));
    expect((await call(routes.managers.step, as("tree"), { manager: "tree", task: "F1-a" })).status).toBe(200);
    expect(await call(routes.managers.step, as("tree"), { manager: "tree", task: "F1" })).toMatchObject({ status: 409, body: { code: "limit-reached" } });
    // Its report still goes in, so work under way isn't lost.
    expect((await call(routes.managers.report, as("tree"), { manager: "tree", task: "F1-a" }, { passed: true, output: "ok" })).status).toBe(200);

    expect((await call(routes.managers.add, "joe", {}, { name: "timed", board: "site", workers: true, limits: { hours: 1 } })).status).toBe(201);
    const timed = { token: (await call(routes.managers.start, machine, { manager: "timed" }, { sessionId: "s-timed" })).body.token as string };
    clock.nowMs += 61 * 60_000;
    expect(await call(routes.managers.step, timed, { manager: "timed", task: "X1" })).toMatchObject({ status: 409, body: { code: "limit-reached", reason: expect.stringContaining("its 1h") } });
  });
});

describe("several managers at once", () => {
  test("two with overlapping scopes both run; only one gets a task's step", async () => {
    const { routes, call, as, refusalsOf } = await setUp();
    const built = await call(routes.managers.step, as("tree"), { manager: "tree", task: "F1-a" });
    await call(routes.managers.report, as("tree"), { manager: "tree", task: "F1-a" }, report(built.body.assignment));
    // F1-a is at review now: in tree's scope and in reviewer's.
    const both = await Promise.all([call(routes.managers.step, as("tree"), { manager: "tree", task: "F1-a" }), call(routes.managers.step, as("reviewer"), { manager: "reviewer", task: "F1-a" })]);
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(both.find((answer) => answer.status === 409)?.body.code).toBe("claimed");
    const winner = both[0]!.status === 200 ? "tree" : "reviewer";
    const loser = winner === "tree" ? "reviewer" : "tree";
    // Losing a race isn't stepping out of line: not counted.
    expect(await refusalsOf(loser)).toBe(0);
    // Only the one holding the claim reports it.
    const given = both.find((answer) => answer.status === 200)!.body;
    expect(await call(routes.managers.report, as(loser), { manager: loser, task: "F1-a" }, report(given.assignment))).toMatchObject({ status: 409, body: { code: "not-claimer" } });
    expect((await call(routes.managers.report, as(winner), { manager: winner, task: "F1-a" }, report(given.assignment))).status).toBe(200);
  });
});

describe("stopping", () => {
  test("a machine telling of an ended session stops only that run; a newer run keeps its token", async () => {
    const { routes, call, as, machine } = await setUp();
    const newer = (await call(routes.managers.start, machine, { manager: "fixer" }, { sessionId: "s-fixer-2" })).body.token as string;
    expect((await call(routes.managers.stop, machine, { manager: "fixer" }, { sessionId: "s-fixer" })).status).toBe(200);
    expect((await call(routes.managers.next, { token: newer }, { manager: "fixer" })).status).toBe(200);
    expect((await call(routes.managers.stop, machine, { manager: "fixer" }, { sessionId: "s-fixer-2" })).status).toBe(200);
    expect((await call(routes.managers.next, { token: newer }, { manager: "fixer" })).status).toBe(403);
    // A person's stop, naming no session, stops whichever runs.
    expect((await call(routes.managers.stop, "joe", { manager: "tree" })).status).toBe(200);
    expect((await call(routes.managers.next, as("tree"), { manager: "tree" })).status).toBe(403);
  });
});

describe("questions", () => {
  test("a question that blocks shipping holds the final step until the owner answers it", async () => {
    const { routes, call, as } = await setUp();
    const claimed = await call(routes.managers.claim, as("fixer"), { manager: "fixer", task: "B1" });
    const asked = [{ type: { text: "note" }, valueString: "question: blocks shipping: may the old API go?" }, { type: { text: "note" }, valueString: "question: is blue fine?" }];
    expect(await call(routes.managers.report, as("fixer"), { manager: "fixer", task: "B1" }, report(claimed.body.assignment, "fixed", asked))).toMatchObject({ status: 200, body: { step: "review" } });
    const view = (await call(routes.show, "joe", { board: "site" }, undefined, "GET")).body as { questions: { id: string; text: string; blocksShipping: boolean; from: string }[] };
    expect(view.questions).toEqual([
      expect.objectContaining({ id: "q1", task: "B1", step: "build", text: "may the old API go?", blocksShipping: true, from: "manager:fixer" }),
      expect.objectContaining({ id: "q2", text: "is blue fine?", blocksShipping: false }),
    ]);
    const reviewed = await call(routes.managers.step, as("fixer"), { manager: "fixer", task: "B1" });
    await call(routes.managers.report, as("fixer"), { manager: "fixer", task: "B1" }, report(reviewed.body.assignment));
    // B1 is at ship, its final step: held by q1.
    expect(await call(routes.managers.step, as("fixer"), { manager: "fixer", task: "B1" })).toMatchObject({ status: 409, body: { code: "waiting", reason: expect.stringContaining("q1 blocks shipping") } });
    expect((await call(routes.answer, { token: undefined }, { board: "site", question: "q1" }, { answer: "yes" })).status).toBe(403);
    expect((await call(routes.answer, "joe", { board: "site", question: "q1" }, { answer: "yes, drop it" })).status).toBe(200);
    expect(await call(routes.answer, "joe", { board: "site", question: "q1" }, { answer: "again" })).toMatchObject({ status: 409, body: { code: "answered" } });
    expect(await call(routes.managers.step, as("fixer"), { manager: "fixer", task: "B1" })).toMatchObject({ status: 200, body: { kind: "run" } });
  });
});
