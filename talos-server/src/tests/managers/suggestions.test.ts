// Phase 5 (docs/LOOP_PLAN.md): a manager reads the board's most corrected
// step and proposes one change; only a signed-in person accepts or rejects
// it, and accepting adds its line to the board's own workflow. And a
// worker's question a manager forwards as a decision is answered on the
// board when its owner answers the decision.
import { describe, expect, test } from "bun:test";
import type { BunRequest } from "bun";
import { BEARER_PREFIX, MANAGER_TOKEN_HEADER, type BoardView, type ManagerTune } from "talos-shared";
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

const WORKFLOW = `steps:
  build:
    worker: edit
    instructions: Make the change.
    next: [review]
  review:
    worker: read
    instructions: Check the change.
    next: [done, build]
`;

type Who = "joe" | "machine" | { token: string };
const requestAs = (who: Who, body: unknown, params: Record<string, string>): BunRequest => {
  if (who === "joe") return testRequest({ method: "POST", githubId: JOE, body, params });
  const headers = new Headers({ authorization: `${BEARER_PREFIX}${formatDeviceKey({ deviceId: joeKey.deviceId, secret: joeKey.secret })}` });
  if (who !== "machine") headers.set(MANAGER_TOKEN_HEADER, who.token);
  return Object.assign(new Request("https://talos.test/x", { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) }), { params }) as unknown as BunRequest;
};

const setUp = async () => {
  const { table } = fakeBoardsTable();
  const routes = createBoardRoutes(table, machinesTable, checks, machineRoutes.findMachineForRequest, quietLog);
  const call = async (handler: (request: BunRequest, address: string) => Promise<Response>, who: Who, params: Record<string, string> = {}, body?: unknown) => {
    const response = await handler(requestAs(who, body, params), TEST_ADDRESS);
    return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, unknown> };
  };
  expect((await call(routes.create, "joe", {}, { name: "site", workflow: WORKFLOW })).status).toBe(201);
  expect((await call(routes.addTask, "joe", { board: "site" }, { id: "B1", title: "A bug", type: "bug" })).status).toBe(201);
  expect((await call(routes.managers.add, "joe", {}, { name: "fixer", board: "site", workers: false })).status).toBe(201);
  expect((await call(routes.managers.add, "joe", {}, { name: "reviewer", board: "site", workers: true, scope: { steps: ["review"] } })).status).toBe(201);
  expect(await call(routes.managers.start, "machine", { manager: "fixer" })).toMatchObject({ status: 400, body: { code: "invalid" } });
  const fixer = { token: (await call(routes.managers.start, "machine", { manager: "fixer" }, { sessionId: "s-fixer" })).body.token as string };
  const reviewer = { token: (await call(routes.managers.start, "machine", { manager: "reviewer" }, { sessionId: "s-reviewer" })).body.token as string };
  const show = async () => (await routes.show(testRequest({ githubId: JOE, params: { board: "site" } }), TEST_ADDRESS).then((response) => response.json())) as BoardView;
  // The fixer builds B1 and the review sends it back, three times: build is corrected three times.
  const sendBack = async () => {
    const built = await call(routes.managers.claim, fixer, { manager: "fixer", task: "B1" });
    const assignment = built.body.assignment as { executionPeriod: { start: string } };
    const report = (decision: string) => ({ report: { ...assignment, status: "completed", executionPeriod: { start: assignment.executionPeriod.start, end: new Date().toISOString() }, output: [{ type: { text: "summary" }, valueString: "done" }, { type: { text: "decision" }, valueString: decision }] } });
    expect((await call(routes.managers.report, fixer, { manager: "fixer", task: "B1" }, report("pass"))).status).toBe(200);
    const reviewed = await call(routes.managers.claim, fixer, { manager: "fixer", task: "B1" });
    const reviewAssignment = reviewed.body.assignment as { executionPeriod: { start: string } };
    const back = { report: { ...reviewAssignment, status: "completed", executionPeriod: { start: reviewAssignment.executionPeriod.start, end: new Date().toISOString() }, output: [{ type: { text: "summary" }, valueString: "the title is wrong" }, { type: { text: "decision" }, valueString: "next:build" }] } };
    expect((await call(routes.managers.report, fixer, { manager: "fixer", task: "B1" }, back)).status).toBe(200);
  };
  return { routes, call, fixer, reviewer, show, sendBack };
};

const SUGGESTION = { step: "build", problem: "the title keeps being wrong", evidence: ["B1 sent back 3 times"], change: "Check the page title before you report.", why: "review sent it back for the title" };

describe("suggestions", () => {
  test("tune names the most corrected step once it's corrected enough, with what was said; a scope without it sees none", async () => {
    const { routes, call, fixer, reviewer, sendBack } = await setUp();
    expect((await call(routes.managers.tune, fixer, { manager: "fixer" })).body).toEqual({ candidate: null, pending: null } satisfies ManagerTune);
    for (const _round of [1, 2, 3]) await sendBack();
    const tuned = (await call(routes.managers.tune, fixer, { manager: "fixer" })).body as ManagerTune;
    expect(tuned.candidate).toMatchObject({ step: "build", corrections: 3, byKind: { "sent back from review": 3 }, instructionsNow: "Make the change." });
    expect((await call(routes.managers.tune, reviewer, { manager: "reviewer" })).body).toMatchObject({ candidate: null });
  });

  test("a manager suggests one at a time and only inside its scope's steps; only Joe, signed in, accepts, and the workflow gets the line", async () => {
    const { routes, call, fixer, reviewer, show } = await setUp();
    expect(await call(routes.managers.suggest, reviewer, { manager: "reviewer" }, SUGGESTION)).toMatchObject({ status: 403, body: { code: "out-of-scope" } });
    expect(await call(routes.managers.suggest, fixer, { manager: "fixer" }, { ...SUGGESTION, change: "" })).toMatchObject({ status: 400, body: { code: "invalid" } });
    expect(await call(routes.managers.suggest, fixer, { manager: "fixer" }, SUGGESTION)).toMatchObject({ status: 201, body: { step: "build" } });
    expect((await show()).suggestion).toMatchObject({ ...SUGGESTION, by: "manager:fixer" });
    expect(await call(routes.managers.suggest, fixer, { manager: "fixer" }, { ...SUGGESTION, change: "Something else." })).toMatchObject({ body: { code: "pending" } });
    expect((await call(routes.managers.tune, fixer, { manager: "fixer" })).body).toMatchObject({ pending: { step: "build" } });

    // No machine key and no manager accepts it.
    const shownSuggestion = (await show()).suggestion!;
    const shown = { atIso: shownSuggestion.atIso, change: shownSuggestion.change };
    expect((await call(routes.acceptSuggestion, "machine", { board: "site" }, shown)).status).toBe(403);
    expect((await call(routes.acceptSuggestion, fixer, { board: "site" }, shown)).status).toBe(403);
    expect((await call(routes.rejectSuggestion, fixer, { board: "site" }, { ...shown, why: "no" })).status).toBe(403);
    // Joe accepts only the suggestion the page showed him.
    expect(await call(routes.acceptSuggestion, "joe", { board: "site" })).toMatchObject({ status: 400, body: { code: "invalid" } });
    expect(await call(routes.acceptSuggestion, "joe", { board: "site" }, { ...shown, change: "Something he never saw." })).toEqual({ status: 409, body: { code: "suggestion-changed", reason: "the suggestion changed; look again" } });
    expect(await call(routes.rejectSuggestion, "joe", { board: "site" }, { ...shown, atIso: new Date(0).toISOString(), why: "no" })).toMatchObject({ status: 409, body: { code: "suggestion-changed" } });
    expect(await call(routes.acceptSuggestion, "joe", { board: "site" }, shown)).toMatchObject({ status: 200, body: { step: "build", change: SUGGESTION.change } });
    const view = await show();
    expect(view.suggestion).toBeUndefined();
    // The next claim of build is briefed with the new line.
    const claimed = await call(routes.managers.claim, fixer, { manager: "fixer", task: "B1" });
    expect(claimed.body.briefing).toContain(`Make the change.\n${SUGGESTION.change}`);
  });

  test("a rejected change is remembered, and the same change can't come back reworded a little", async () => {
    const { routes, call, fixer, show } = await setUp();
    await call(routes.managers.suggest, fixer, { manager: "fixer" }, SUGGESTION);
    const { atIso, change } = (await show()).suggestion!;
    expect((await call(routes.rejectSuggestion, "joe", { board: "site" }, { atIso, change, why: "too narrow" })).status).toBe(200);
    expect(await call(routes.managers.suggest, fixer, { manager: "fixer" }, { ...SUGGESTION, change: "Check the page title before you report it." })).toMatchObject({ body: { code: "rejected-before", reason: expect.stringContaining("too narrow") } });
    expect((await call(routes.managers.tune, fixer, { manager: "fixer" })).body).toMatchObject({ pending: null });
  });
});

describe("a forwarded question", () => {
  test("is answered on the board when Joe answers the decision in the manager's own session, as it was forwarded", async () => {
    const { routes, call, fixer, show } = await setUp();
    const built = await call(routes.managers.claim, fixer, { manager: "fixer", task: "B1" });
    const assignment = built.body.assignment as { executionPeriod: { start: string } };
    const asked = [{ type: { text: "note" }, valueString: "question: blocks shipping: may the old API go?" }];
    const reported = await call(routes.managers.report, fixer, { manager: "fixer", task: "B1" }, { report: { ...assignment, status: "completed", executionPeriod: { start: assignment.executionPeriod.start, end: new Date().toISOString() }, output: [{ type: { text: "summary" }, valueString: "done" }, ...asked] } });
    // It comes back with its id, as the manager forwards it.
    expect(reported.body.questions).toEqual(["q1: blocks shipping: may the old API go?"]);
    const { answerForwarded } = routes.managers;
    await answerForwarded(personIdOf(JOE), "s-other", "q1: blocks shipping: may the old API go?", "yes", "Joe");
    await answerForwarded(personIdOf(JOE), "s-fixer", "q1: blocks shipping: may the new API go?", "yes", "Joe");
    await answerForwarded(personIdOf(3), "s-fixer", "q1: blocks shipping: may the old API go?", "yes", "Eve");
    expect((await show()).questions.map((question) => question.id)).toEqual(["q1"]);
    await answerForwarded(personIdOf(JOE), "s-fixer", "q1: blocks shipping: may the old API go?", "yes", "Joe");
    expect((await show()).questions).toEqual([]);
  });
});
