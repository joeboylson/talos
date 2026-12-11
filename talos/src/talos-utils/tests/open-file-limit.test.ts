import { expect, test } from "bun:test";
import { withOpenFileLimit } from "../index";

test("withOpenFileLimit lowers the hard and soft limit, then runs the command it's given", async () => {
  const run = Bun.spawn([...withOpenFileLimit(123, "limited"), "/bin/sh", "-c", "echo $(ulimit -Hn) $(ulimit -Sn)"], { stdout: "pipe" });
  expect((await new Response(run.stdout).text()).trim()).toBe("123 123");
});
