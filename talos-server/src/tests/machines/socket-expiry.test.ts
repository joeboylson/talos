import { expect, setSystemTime, spyOn, test } from "bun:test";
import { KEEP_ALIVE_GONE_MS, type Logger } from "talos-shared";
import { steadyNow } from "../../talos-relay";
import { CLOSE_CODES } from "../../constants";
import { createConnections, type SocketData } from "../../connections";
import type { MachinesTable } from "../../machines-table";
import { fakeSignInsTable, pageData, personIdOf, signInOf, stillSignedIn } from "../helpers/fakes";

const quietLog: Logger = { event: () => {}, detail: () => {}, warn: () => {} };
const machinesTable = { listOwnMachines: async () => [] } as unknown as MachinesTable;

// A fake socket that records whether it was pinged and how it was closed.
const fakeSocket = (data: SocketData) => {
  const record = { pinged: false, closedWith: null as number | null };
  return { data, record, send: () => {}, ping: () => (record.pinged = true), close: (code: number) => (record.closedWith = code) };
};

const openOn = (handlers: Record<string, (socket: unknown) => void>, socket: unknown) => handlers.open?.(socket);

test("the keep-alive sweep closes a page socket whose session has expired, and pings a fresh one", async () => {
  const connections = createConnections(machinesTable, stillSignedIn, quietLog);
  const handlers = connections.websocketHandlers as unknown as Record<string, (socket: unknown) => void>;

  const expired = fakeSocket({ role: "page", signInId: "github-id:0", signOutCount: 0, personId: "joe", displayName: "joe", expiresAtMs: Date.now() - 1000, checkedAtMs: Date.now() });
  const fresh = fakeSocket({ role: "page", signInId: "github-id:0", signOutCount: 0, personId: "sam", displayName: "sam", expiresAtMs: Date.now() + 60_000, checkedAtMs: Date.now() });
  const machine = fakeSocket({ role: "machine", machineId: "m1", machineName: "atlas", ownerPersonId: "joe", checkedAtMs: 0 });
  [expired, fresh, machine].forEach((socket) => openOn(handlers, socket));
  await Bun.sleep(0);

  connections.pingAllSockets();

  expect(expired.record.closedWith).toBe(CLOSE_CODES.sessionExpired);
  expect(expired.record.pinged).toBe(false);
  expect(fresh.record.closedWith).toBeNull();
  expect(fresh.record.pinged).toBe(true);
  expect(machine.record.pinged).toBe(true);
});

test("a page whose session ends at this very moment is closed", async () => {
  const nowMs = Date.now();
  setSystemTime(new Date(nowMs));
  const connections = createConnections(machinesTable, stillSignedIn, quietLog);
  const handlers = connections.websocketHandlers as unknown as Record<string, (socket: unknown) => void>;
  const endingNow = fakeSocket({ role: "page", signInId: "github-id:0", signOutCount: 0, personId: "joe", displayName: "joe", expiresAtMs: nowMs, checkedAtMs: Date.now() });
  openOn(handlers, endingNow);
  await Bun.sleep(0);
  connections.pingAllSockets();
  setSystemTime();
  expect(endingNow.record.closedWith).toBe(CLOSE_CODES.sessionExpired);
});

test("a socket heard from lately is kept and pinged; one silent too long (a sleeping laptop) is closed", async () => {
  const connections = createConnections(machinesTable, stillSignedIn, quietLog);
  const handlers = connections.websocketHandlers as unknown as Record<string, (socket: unknown, message?: unknown) => void>;
  const sent: string[] = [];
  const machine = { ...fakeSocket({ role: "machine", machineId: "m1", machineName: "atlas", ownerPersonId: "joe", checkedAtMs: 0 }), send: (text: string) => sent.push(text) };
  const page = fakeSocket({ role: "page", signInId: "github-id:0", signOutCount: 0, personId: "joe", displayName: "joe", expiresAtMs: Date.now() + 3_600_000, checkedAtMs: Date.now() });
  [machine, page].forEach((socket) => openOn(handlers, socket));
  await Bun.sleep(0);
  connections.pingAllSockets();
  expect(sent.some((text) => JSON.parse(text).type === "ping")).toBe(true);
  handlers.pong?.(page);
  connections.pingAllSockets(steadyNow() + KEEP_ALIVE_GONE_MS + 1000);
  expect(machine.record.closedWith).toBe(CLOSE_CODES.silent);
  expect(page.record.closedWith).toBe(CLOSE_CODES.silent);
});

test("a sign-out is kept for checks under way only a minute, and goes once a later one comes", async () => {
  const connections = createConnections(machinesTable, stillSignedIn, quietLog);
  const handlers = connections.websocketHandlers as unknown as Record<string, (socket: unknown) => void>;
  const checkedAtMs = steadyNow();
  connections.disconnectPersonPages("joe");
  const lateCheck = () => fakeSocket({ role: "page", signInId: "github-id:0", signOutCount: 0, personId: "joe", displayName: "joe", expiresAtMs: Date.now() + 60_000, checkedAtMs });
  const soon = lateCheck();
  openOn(handlers, soon);
  await Bun.sleep(0);
  expect(soon.record.closedWith).toBe(CLOSE_CODES.signedOut);
  const nowMs = performance.now();
  const clock = spyOn(performance, "now").mockReturnValue(nowMs + 61_000);
  try {
    connections.disconnectPersonPages("sam");
    const later = lateCheck();
    openOn(handlers, later);
    await Bun.sleep(0);
    expect(later.record.closedWith).toBeNull();
  } finally {
    clock.mockRestore();
  }
});

test("a sign out on another server process closes that sign-in's pages here on the next tick", async () => {
  const signOutCounts = new Map<string, number>();
  const { table } = fakeSignInsTable([1, 2], signOutCounts);
  const connections = createConnections(machinesTable, table.findSignIn, quietLog);
  const handlers = connections.websocketHandlers as unknown as Record<string, (socket: unknown) => void>;
  const pageOf = (githubId: number) => fakeSocket({ ...pageData(personIdOf(githubId)), signInId: signInOf(githubId).signInId });
  const joes = pageOf(1);
  const sams = pageOf(2);
  [joes, sams].forEach((socket) => openOn(handlers, socket));
  await Bun.sleep(0);
  signOutCounts.set(signInOf(1).signInId, 1);
  connections.pingAllSockets();
  await Bun.sleep(0);
  expect(joes.record.closedWith).toBe(CLOSE_CODES.signedOut);
  expect(sams.record.closedWith).toBeNull();
});

test("a machine removed on another server process is cut off here on the next tick", async () => {
  const records = new Map([["m1", { machineId: "m1" }], ["m2", { machineId: "m2" }]]);
  const table = { listOwnMachines: async () => [], findMachine: async (machineId: string) => records.get(machineId) ?? null } as unknown as MachinesTable;
  const connections = createConnections(table, stillSignedIn, quietLog);
  const handlers = connections.websocketHandlers as unknown as Record<string, (socket: unknown) => void>;
  const machineOf = (machineId: string) => fakeSocket({ role: "machine", machineId, machineName: machineId, ownerPersonId: "joe", checkedAtMs: 0 });
  const [removed, kept] = [machineOf("m1"), machineOf("m2")];
  [removed, kept].forEach((socket) => openOn(handlers, socket));
  await Bun.sleep(0);
  records.delete("m1");
  connections.pingAllSockets();
  await Bun.sleep(0);
  expect(removed.record.closedWith).toBe(CLOSE_CODES.machineRemoved);
  expect(kept.record.closedWith).toBeNull();
});
