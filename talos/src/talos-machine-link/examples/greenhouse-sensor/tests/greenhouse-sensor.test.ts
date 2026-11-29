import { expect, test } from "bun:test";
import { describeLine, newestOnHub } from "../reading";
import { runSensor } from "../sensor";

const READINGS = [
  { at: "06:00", tempC: 14.5, humidity: 82 },
  { at: "06:30", tempC: 15.4, humidity: 80 },
  { at: "07:00", tempC: 16.2, humidity: 78 },
  { at: "07:30", tempC: 17.0, humidity: 76 },
];

test("the hub keeps only the newest reading, and a line says what each side has", () => {
  const onHub = newestOnHub(newestOnHub(null, { type: "reading", ...READINGS[0] }), { type: "something-else" });
  expect(onHub).toEqual(READINGS[0]!);
  expect(describeLine(READINGS[1]!, onHub, false)).toBe("06:30  15.4°C  80%   hub: 06:00");
  expect(describeLine(READINGS[1]!, onHub, true)).toBe("06:30  15.4°C  80%   hub: (frozen)");
});

test("after the hub freezes, the link gives up on it, dials again, and the hub ends with the newest reading", async () => {
  const result = await runSensor(
    READINGS,
    {
      // The last reading must come after the freeze ends. The frozen hub drops
      // what it's sent, and the link only sends it again if it reconnects.
      everyMs: 200,
      pingEveryMs: 30,
      freezeAtReading: 1,
      freezeForMs: 250,
      waitMs: 5000,
      link: { silentAfterMs: 120, closeWaitMs: 20, firstRetryMs: 20, longestRetryMs: 80 },
    },
    () => {},
  );
  expect(result.gaveUpOnSilence).toBeGreaterThanOrEqual(1);
  expect(result.hasNewest).toBe(true);
  expect(result.onHub).toEqual(READINGS[3]!);
}, 10_000);
