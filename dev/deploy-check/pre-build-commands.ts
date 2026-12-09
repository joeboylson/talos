// Prints the deploy's pre-build commands (deploy/buildspec.yml) up to its first
// AWS step, so `make deploy-check` runs what the deploy's checks run, and a
// change to the buildspec changes the check too.
const AWS_COMMAND = /\baws\b/;

// The one difference: the four type checks run one at a time. Docker on an 8 GB
// Mac shares its memory with other containers, and all four at once (about
// 1.5 GB) get killed there; the deploy's own machine has room for them.
const ALL_TYPECHECKS = "bun run typecheck";
const ONE_TYPECHECK_AT_A_TIME = 'for folder in talos-shared talos-web talos talos-server; do (cd "$folder" && bun run typecheck) || exit 1; done';

type Buildspec = { phases: { pre_build: { commands: string[] } } };
const buildspec = Bun.YAML.parse(await Bun.file(new URL("../../deploy/buildspec.yml", import.meta.url)).text()) as Buildspec;
const commands = buildspec.phases.pre_build.commands;
const firstAwsStep = commands.findIndex((command) => AWS_COMMAND.test(command));
if (firstAwsStep <= 0) throw new Error("deploy/buildspec.yml's pre_build has no checks before its first AWS step");
const checks = commands.slice(0, firstAwsStep).map((command) => (command === ALL_TYPECHECKS ? ONE_TYPECHECK_AT_A_TIME : command));
if (!checks.includes(ONE_TYPECHECK_AT_A_TIME)) throw new Error(`deploy/buildspec.yml no longer runs "${ALL_TYPECHECKS}"; update dev/deploy-check/pre-build-commands.ts`);
console.log(checks.join("\n"));
