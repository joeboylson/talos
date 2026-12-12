import { expect, test } from "bun:test";
import { timerChanges } from "../../hooks/use-timer-each";

test("a thing keeps its timer while others come and go", () => {
  const first = { id: "a" };
  const second = { id: "b" };
  expect(timerChanges(new Set(), [first])).toEqual({ starting: [first], stopping: [] });
  const changes = timerChanges(new Set([first]), [first, second]);
  expect(changes.starting).toEqual([second]);
  expect(changes.starting[0]).toBe(second);
  expect(changes.stopping).toEqual([]);
  expect(timerChanges(new Set([first, second]), [second])).toEqual({ starting: [], stopping: [first] });
});

test("a changed record is a new thing, so its wait starts again", () => {
  const waiting = { id: "a", retryFor: "busy" };
  const waitingAgain = { ...waiting };
  const changes = timerChanges(new Set([waiting]), [waitingAgain]);
  expect(changes.starting[0]).toBe(waitingAgain);
  expect(changes.stopping[0]).toBe(waiting);
});
