// Checks the server's tables against the AWS emulator: what the unit tests'
// fake tables can't, like key names and DynamoDB's own expressions.
// Run with `make test-db`, which starts and stops a throwaway emulator. Not
// named *.test.ts, so a plain `bun test` (which has no emulator) skips it.
import { describe, expect, test } from "bun:test";
import { ConditionalCheckFailedException, DescribeTableCommand } from "@aws-sdk/client-dynamodb";
import { TABLES, buildTableName, createDocumentClient, createEmulatorTables, type TableName } from "../../dynamo";
import { createMachinesTable } from "../../machines-table";
import { createPairingsTable } from "../../pairings-table";
import { createSettingsTable } from "../../settings-table";
import { createSignInsTable } from "../../sign-ins-table";
import { quietLog } from "../helpers/fakes";

// A fresh prefix each run, so a run never sees an earlier run's rows.
const TABLE_PREFIX = `test-db-${Date.now()}-`;
const tableNameOf = (table: TableName) => buildTableName(TABLE_PREFIX, table);

await createEmulatorTables(TABLE_PREFIX, quietLog);
const documentClient = createDocumentClient(true);
const machinesTable = createMachinesTable(documentClient, tableNameOf("machines"));
const signInsTable = createSignInsTable(documentClient, tableNameOf("signIns"));
const settingsTable = createSettingsTable(documentClient, tableNameOf("settings"));
const pairingsTable = createPairingsTable<{ personId: string }>(documentClient, tableNameOf("pairings"));

test.each(Object.keys(TABLES) as TableName[])("the %s table is keyed by the field the code uses", async (table) => {
  const described = await documentClient.send(new DescribeTableCommand({ TableName: tableNameOf(table) }));
  expect(described.Table?.KeySchema).toEqual([{ AttributeName: TABLES[table].keyField, KeyType: "HASH" }]);
});

describe("machines", () => {
  const atlas = { machineId: "m-atlas", machineName: "atlas", ownerPersonId: "joe", keyHash: "hash", pairedAtMs: 1 };
  const spark = { machineId: "m-spark", machineName: "spark", ownerPersonId: "eve", keyHash: "hash", pairedAtMs: 2 };

  test("a saved machine is found by its id and listed only for its owner", async () => {
    await machinesTable.saveMachine(atlas);
    await machinesTable.saveMachine(spark);
    expect(await machinesTable.findMachine(atlas.machineId)).toEqual(atlas);
    expect(await machinesTable.listOwnMachines("joe")).toEqual([atlas]);
    expect(await machinesTable.listOwnMachines("eve")).toEqual([spark]);
    expect(await machinesTable.listOwnMachines("nobody")).toEqual([]);
  });

  test("renaming changes only the name, and removing it leaves it gone, even from a late rename", async () => {
    expect(await machinesTable.renameMachine(atlas.machineId, "renamed")).toBe(true);
    expect(await machinesTable.findMachine(atlas.machineId)).toEqual({ ...atlas, machineName: "renamed" });
    await machinesTable.removeMachine(atlas.machineId);
    expect(await machinesTable.renameMachine(atlas.machineId, "late")).toBe(false);
    expect(await machinesTable.findMachine(atlas.machineId)).toBeNull();
  });
});

describe("sign-ins", () => {
  const signIn = { signInId: "github-id:34290408", personId: "joe", displayName: "joeboylson", linkedAtMs: 5 };

  test("a saved sign-in is found by its id", async () => {
    expect(await signInsTable.saveSignIn(signIn)).toBe(true);
    expect(await signInsTable.findSignIn(signIn.signInId)).toEqual(signIn);
    expect(await signInsTable.findSignIn("github-id:1")).toBeNull();
  });

  test("a second save of the same sign-in is turned down and leaves the first", async () => {
    expect(await signInsTable.saveSignIn({ ...signIn, personId: "someone-else" })).toBe(false);
    expect(await signInsTable.findSignIn(signIn.signInId)).toEqual(signIn);
  });

  test("each sign out counts, and keeps the rest of the sign-in", async () => {
    await signInsTable.endSessions(signIn.signInId);
    await signInsTable.endSessions(signIn.signInId);
    expect(await signInsTable.findSignIn(signIn.signInId)).toEqual({ ...signIn, signOutCount: 2 });
  });

  test("signing out a sign-in that doesn't exist fails and makes no row", async () => {
    await expect(signInsTable.endSessions("github-id:404")).rejects.toBeInstanceOf(ConditionalCheckFailedException);
    expect(await signInsTable.findSignIn("github-id:404")).toBeNull();
  });
});

describe("settings", () => {
  test("a fresh table reads as new people off, and a saved setting reads back", async () => {
    expect(await settingsTable.readSettings()).toEqual({ allowNewPeople: false });
    await settingsTable.saveSettings({ allowNewPeople: true });
    expect(await settingsTable.readSettings()).toEqual({ allowNewPeople: true });
  });
});

describe("pairings", () => {
  const NOW_MS = 1_000_000;
  const waiting = { pairingId: "p-1", code: "ABCD-EFGH", deviceName: "atlas", source: "203.0.113.7", expiresAtMs: NOW_MS + 60_000, approver: null };
  const joe = { personId: "joe" };

  test("a started pairing is found and listed, with no approver yet", async () => {
    await pairingsTable.add(waiting, NOW_MS);
    expect(await pairingsTable.find(waiting.pairingId)).toEqual(waiting);
    expect(await pairingsTable.list()).toEqual([waiting]);
    expect(await pairingsTable.find("p-404")).toBeNull();
  });

  test("nothing is taken before approval; a code is approved once; the key is taken once", async () => {
    expect(await pairingsTable.take(waiting.pairingId, NOW_MS)).toBeNull();
    expect(await pairingsTable.approve(waiting.pairingId, joe, NOW_MS)).toBe(true);
    expect(await pairingsTable.approve(waiting.pairingId, { personId: "eve" }, NOW_MS)).toBe(false);
    expect(await pairingsTable.take(waiting.pairingId, NOW_MS)).toEqual({ ...waiting, approver: joe });
    expect(await pairingsTable.take(waiting.pairingId, NOW_MS)).toBeNull();
    expect(await pairingsTable.find(waiting.pairingId)).toBeNull();
  });

  test("an expired pairing can't be approved or taken, even before DynamoDB deletes it", async () => {
    const expired = { ...waiting, pairingId: "p-2" };
    await pairingsTable.add(expired, NOW_MS);
    expect(await pairingsTable.approve(expired.pairingId, joe, expired.expiresAtMs)).toBe(false);
    expect(await pairingsTable.approve(expired.pairingId, joe, NOW_MS)).toBe(true);
    expect(await pairingsTable.take(expired.pairingId, expired.expiresAtMs)).toBeNull();
  });
});
