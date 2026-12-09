import { expect, test } from "bun:test";
import { ENTERED_ON_CHECK, runLogin } from "../login";
import { loggedIn, waitingDots } from "../view";

test("the screen lines", () => {
  expect(waitingDots(2)).toBe("jot: waiting..");
  expect(loggedIn("rosa", "abcdefgh")).toBe("jot: logged in as rosa (key abcdef…saved)");
});

test("prints one code, waits until it's entered, and logs in as the owner", async () => {
  const lines: string[] = [];
  const key = await runLogin({ deviceName: "jot", owner: "rosa", service: "https://jot.test" }, (line) => lines.push(line));
  expect(key).toBe("jot-key");
  expect(lines[0]).toBe("jot: open https://jot.test/device and enter PAIR-0001");
  expect(lines.filter((line) => line.startsWith("jot: waiting"))).toHaveLength(ENTERED_ON_CHECK - 1);
  expect(lines.at(-1)).toStartWith("jot: logged in as rosa");
});
