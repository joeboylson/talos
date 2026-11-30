import { expect, test } from "bun:test";
import { createDiskChecks, diskSlotCount, threadPoolSize } from "../../disk-checks";

const never = () => new Promise<string>(() => {});
const soon = (value: string) => () => Bun.sleep(5).then(() => value);

test("there are at most two slots, and one thread is always left free", () => {
  expect([2, 3, 8].map(diskSlotCount)).toEqual([1, 2, 2]);
});

test("the pool's size follows Bun's overrides, and the smallest counts", () => {
  expect(threadPoolSize({}, 8)).toBe(8);
  expect(threadPoolSize({ UV_THREADPOOL_SIZE: "2" }, 8)).toBe(2);
  expect(threadPoolSize({ UV_THREADPOOL_SIZE: "4", GOMAXPROCS: "3" }, 8)).toBe(3);
  expect(threadPoolSize({ UV_THREADPOOL_SIZE: "nonsense" }, 8)).toBe(8);
});

test("healthy checks all get their turn", async () => {
  const run = createDiskChecks(2, 500, 20);
  const answers = await Promise.all(["a", "b", "c", "d", "a"].map((key) => run({ key }, soon(key))));
  expect(answers).toEqual(["a", "b", "c", "d", "a"]);
});

test("a stuck folder doesn't stop others, and holds its own place", async () => {
  const run = createDiskChecks(2, 60, 20);
  const stuck = run({ key: "stuck" }, never);
  expect(await run({ key: "ok" }, soon("ok"))).toBe("ok");
  expect(await stuck).toBe("slow");
  expect(await run({ key: "stuck" }, soon("again"))).toBe("busy");
  expect(await run({ key: "ok" }, soon("still ok"))).toBe("still ok");
});

test("once stuck checks hold every slot the rest are busy, until one ends", async () => {
  const run = createDiskChecks(1, 40, 20);
  let finish = (_value: string) => {};
  const stuck = run({ key: "a" }, () => new Promise<string>((resolve) => (finish = resolve)));
  expect(await stuck).toBe("slow");
  expect(await run({ key: "b" }, soon("b"))).toBe("busy");
  finish("late");
  await Bun.sleep(1);
  expect(await run({ key: "b" }, soon("b"))).toBe("b");
});

test("a full queue is busy at once, and an expired check never runs", async () => {
  const run = createDiskChecks(1, 40, 1);
  let hasRun = false;
  void run({ key: "a" }, never);
  const waiting = run({ key: "b" }, async () => {
    hasRun = true;
    return "b";
  });
  expect(await run({ key: "c" }, soon("c"))).toBe("busy");
  expect(await waiting).toBe("busy");
  expect(hasRun).toBe(false);
});

test("a click goes before loading ahead, which stops for it, and a queue full of loading ahead never turns one away", async () => {
  const run = createDiskChecks(2, 500, 1);
  const order: string[] = [];
  // The click and this are for one folder, so the click waits for it to stop.
  const ahead = run({ key: "a", isAhead: true }, async (shouldStop) => {
    while (!shouldStop()) await Bun.sleep(1);
    order.push("ahead stopped");
    return "stopped";
  });
  const nextAhead = run({ key: "b", isAhead: true }, async () => {
    order.push("next ahead");
    return "ahead";
  });
  const click = run({ key: "a" }, async () => {
    order.push("click");
    return "click";
  });
  expect(await Promise.all([ahead, nextAhead, click])).toEqual(["stopped", "ahead", "click"]);
  expect(order).toEqual(["ahead stopped", "click", "next ahead"]);
});

test("loading ahead always leaves a slot for clicks, even when every folder it tries is stuck", async () => {
  const run = createDiskChecks(2, 60, 20);
  const stuck = ["a", "b"].map((key) => run({ key, isAhead: true }, never));
  expect(await run({ key: "ok" }, soon("ok"))).toBe("ok");
  expect(await Promise.all(stuck)).toEqual(["slow", "busy"]);
  expect(await run({ key: "ok" }, soon("still ok"))).toBe("still ok");
});

test("with one slot, loading ahead never runs", async () => {
  const run = createDiskChecks(1, 30, 20);
  expect(await run({ key: "a", isAhead: true }, soon("a"))).toBe("busy");
  expect(await run({ key: "a" }, soon("a"))).toBe("a");
});

test("one load ahead waiting doesn't lift the limit on clicks", async () => {
  const run = createDiskChecks(1, 40, 3);
  void run({ key: "stuck" }, never);
  void run({ key: "ahead", isAhead: true }, never);
  let refusedAtOnce = 0;
  const clicks = Array.from({ length: 10 }, (_, index) => run({ key: `click-${index}` }, never).then(() => void (refusedAtOnce += 1)));
  await Bun.sleep(5);
  expect(refusedAtOnce).toBe(7);
  await Promise.all(clicks);
});

test("a check can be given less time than usual", async () => {
  const run = createDiskChecks(1, 60_000, 3);
  expect(await run({ key: "a", limitMs: 10 }, never)).toBe("slow");
});
