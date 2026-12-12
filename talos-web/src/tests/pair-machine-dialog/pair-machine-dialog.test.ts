import { expect, test } from "bun:test";
import type { MachineSummary } from "talos-shared";
import { hasNewMachineConnected } from "../../components/pair-machine-dialog";

const machine = (machineId: string, isConnected = true) => ({ machineId, machineName: "MacBook-Pro", isConnected }) as MachineSummary;

test("the dialog waits for the newly paired machine, not another already there with its name", () => {
  const confirming = { machineName: "MacBook-Pro", knownIds: ["old"] };
  expect(hasNewMachineConnected([machine("old")], confirming)).toBe(false);
  expect(hasNewMachineConnected([machine("old"), machine("new", false)], confirming)).toBe(false);
  expect(hasNewMachineConnected([machine("old"), machine("new")], confirming)).toBe(true);
  expect(hasNewMachineConnected([machine("new")], null)).toBe(false);
});
