import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runHomes, type HomesData } from "../homes";
import { canSet, describeList, thermostatList } from "../view";

const data = JSON.parse(readFileSync(join(import.meta.dir, "..", "data", "homes.json"), "utf8")) as HomesData;

test("the list shows each thermostat's last setting, online or not, and a phone sets only its own home's", () => {
  const view = {
    liveReports: new Map(),
    shownReports: new Map([["attic", { tempC: 12.5, targetC: 10 }]]),
    connectedDeviceIds: new Set(["hall"]),
  };
  const lines = thermostatList(["hall", "attic"], view);
  expect(lines).toEqual([
    { thermostat: "hall", isOnline: true, tempC: null, targetC: null },
    { thermostat: "attic", isOnline: false, tempC: 12.5, targetC: 10 },
  ]);
  expect(describeList(lines)[1]).toBe("attic    12.5° → 10.0°  offline (last seen)");
  expect(canSet("parks", "parks")).toBe(true);
  expect(canSet("parks", "lees")).toBe(false);
  expect(canSet("parks", undefined)).toBe(false);
});

test("the phone warms the hall, is refused the neighbours', and still sees the attic after it goes offline", async () => {
  const result = await runHomes(data, () => {});
  expect(result.isWarmed).toBe(true);
  expect(result.isRefused).toBe(true);
  expect(result.phoneList).toEqual([
    { thermostat: "hall", isOnline: true, tempC: 18.5, targetC: 21 },
    { thermostat: "bedroom", isOnline: true, tempC: 17, targetC: 18 },
    { thermostat: "attic", isOnline: false, tempC: 12.5, targetC: 10 },
  ]);
}, 10_000);
