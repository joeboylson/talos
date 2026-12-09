import { describe, expect, test } from "bun:test";
import { chooseMachineName } from "../../machine-routes";
import { parseMachineKey } from "../../machine-keys";
import { createDeviceKey, formatDeviceKey } from "../../talos-pairing";

test("a formatted key parses back to itself", () => {
  const machineKey = createDeviceKey();
  expect(parseMachineKey(`Bearer ${formatDeviceKey(machineKey)}`)).toEqual(machineKey);
});

test.each([
  ["no header", null],
  ["empty header", ""],
  ["no Bearer prefix", "id.secret"],
  ["lowercase prefix", "bearer id.secret"],
  ["no secret", "Bearer id"],
  ["empty secret", "Bearer id."],
  ["empty id", "Bearer .secret"],
  ["too many parts", "Bearer id.secret.extra"],
  ["a machine id that isn't a UUID", "Bearer id.secret"],
])("rejects %s", (_label, authorizationHeader) => {
  expect(parseMachineKey(authorizationHeader)).toBeNull();
});

describe("chooseMachineName", () => {
  const machine = (machineId: string, machineName: string) => ({ machineId, machineName, ownerPersonId: "joe", keyHash: "h", pairedAtMs: 0 });
  const MACHINES = [machine("1", "work-mac"), machine("2", "spark")];

  test("cleans up the typed name", () => {
    expect(chooseMachineName("Joe's Laptop", MACHINES, "1")).toBe("joes-laptop");
  });

  test("keeping its own name is fine", () => {
    expect(chooseMachineName("work-mac", MACHINES, "1")).toBe("work-mac");
  });

  test("another machine's name gets -2", () => {
    expect(chooseMachineName("spark", MACHINES, "1")).toBe("spark-2");
  });
});
