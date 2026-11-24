// Prints the deploy's pre-build commands (deploy/buildspec.yml) up to its first
// AWS step, so `make deploy-check` runs exactly what the deploy's checks run,
// and a change to the buildspec changes the check too.
const AWS_COMMAND = /\baws\b/;

type Buildspec = { phases: { pre_build: { commands: string[] } } };
const buildspec = Bun.YAML.parse(await Bun.file(new URL("../../deploy/buildspec.yml", import.meta.url)).text()) as Buildspec;
const commands = buildspec.phases.pre_build.commands;
const firstAwsStep = commands.findIndex((command) => AWS_COMMAND.test(command));
if (firstAwsStep <= 0) throw new Error("deploy/buildspec.yml's pre_build has no checks before its first AWS step");
console.log(commands.slice(0, firstAwsStep).join("\n"));
