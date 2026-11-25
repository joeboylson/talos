import { expect, test } from "bun:test";
import { applyToHubLog, EMPTY_HUB_LOG, hubLogText, isWhole } from "../log";
import { runBuild } from "../worker";

const LINES = Array.from({ length: 16 }, (_, index) => ({ n: index + 1, text: `step ${index + 1}` }));

test("the hub's log counts a line that came before an older one, and reads back in order", () => {
  const jumped = applyToHubLog(EMPTY_HUB_LOG, { type: "log", lines: [LINES[0], LINES[2]] });
  expect(jumped.outOfOrder).toBe(1);
  const filled = applyToHubLog(jumped, { type: "log", lines: [LINES[1]] });
  expect(hubLogText(filled)).toBe("step 1\nstep 2\nstep 3");
  expect(isWhole(filled, LINES.slice(0, 3))).toBe(true);
});

test("a connection dropped mid-build still leaves the whole log on the hub, with no line before an older one", async () => {
  const result = await runBuild(
    LINES,
    // The resend is slow enough that new lines are written while it runs.
    { everyMs: 15, pingEveryMs: 50, dropAtLine: 6, waitMs: 5000, link: { firstRetryMs: 20, longestRetryMs: 80, maxBatchItems: 2, resendBytesPerMs: 0.5 } },
    () => {},
  );
  expect(result.isComplete).toBe(true);
  expect(result.hubLog.outOfOrder).toBe(0);
}, 10_000);
