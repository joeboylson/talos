import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// deploy/update-and-wait.sh against a fake `aws` (and a `sleep` that doesn't):
// no real AWS. The fake lists the old deploy as newest for `listsBeforeNew`
// calls after the update, as AWS can, then the new one.
const SCRIPT = join(import.meta.dir, "../../../../deploy/update-and-wait.sh");
const SERVICE_ARN = "arn:aws:ecs:us-east-1:1:service/talos-cluster/talos";
const scratch = mkdtempSync(join(tmpdir(), "talos-deploy-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const FAKE_AWS = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/calls"
case "$*" in
  *update-express-gateway-service*) touch "$FAKE_DIR/updated" ;;
  *list-service-deployments*)
    if [ ! -e "$FAKE_DIR/updated" ]; then echo old-deploy; exit 0; fi
    echo x >> "$FAKE_DIR/lists"
    if [ "$(wc -l < "$FAKE_DIR/lists")" -gt "$LISTS_BEFORE_NEW" ]; then echo new-deploy; else echo old-deploy; fi ;;
  *"--service-deployment-arns old-deploy"*) echo SUCCESSFUL ;;
  *"--service-deployment-arns new-deploy"*) echo x >> "$FAKE_DIR/states"; sed -n "$(wc -l < "$FAKE_DIR/states")p" "$FAKE_DIR/new-states" ;;
esac
`;

const runDeploy = (name: string, listsBeforeNew: number, newStates: string[]) => {
  const fakeDir = join(scratch, name);
  mkdirSync(join(fakeDir, "bin"), { recursive: true });
  writeFileSync(join(fakeDir, "bin", "aws"), FAKE_AWS);
  writeFileSync(join(fakeDir, "bin", "sleep"), "#!/bin/sh\n");
  chmodSync(join(fakeDir, "bin", "aws"), 0o755);
  chmodSync(join(fakeDir, "bin", "sleep"), 0o755);
  writeFileSync(join(fakeDir, "new-states"), `${newStates.join("\n")}\n`);
  const run = Bun.spawnSync(["sh", SCRIPT, SERVICE_ARN, join(fakeDir, "container.json")], {
    env: { PATH: `${join(fakeDir, "bin")}:/usr/bin:/bin`, FAKE_DIR: fakeDir, LISTS_BEFORE_NEW: String(listsBeforeNew) },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { exitCode: run.exitCode, stdout: run.stdout.toString(), calls: readFileSync(join(fakeDir, "calls"), "utf8") };
};

test("waits for the deploy the update started, even when AWS lists it late", () => {
  const { exitCode, calls } = runDeploy("late", 3, ["PENDING", "IN_PROGRESS", "SUCCESSFUL"]);
  expect(exitCode).toBe(0);
  expect(calls).toContain("--service-deployment-arns new-deploy");
  expect(calls).not.toContain("--service-deployment-arns old-deploy");
  expect(calls).toContain(`--primary-container file://${join(scratch, "late", "container.json")}`);
});

test("fails when the new deploy is rolled back", () => {
  const { exitCode, stdout } = runDeploy("rolled-back", 0, ["IN_PROGRESS", "ROLLBACK_SUCCESSFUL"]);
  expect(exitCode).toBe(1);
  expect(stdout).toContain("Deploy: ROLLBACK_SUCCESSFUL");
});

test("fails when the update starts no deploy", () => {
  const { exitCode, stdout } = runDeploy("never", 1000, []);
  expect(exitCode).toBe(1);
  expect(stdout).toContain("started no deploy");
});
