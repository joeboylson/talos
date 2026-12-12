// The live checks' session runner: talos's own kinds and folder check, but it
// also saves the sessions' link secrets in its throwaway home for the checks.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPLY_LENGTH } from "../../talos/src/reply-levels";
import { HANDOFF, OUTPUT_KINDS, PROSE_TURN } from "../../talos/src/session-outputs";
import { checkSessionFolder } from "../../talos/src/subfolders";
import { runSessionRunner } from "../../talos/src/talos-sessions";
import { heldSessions } from "../../talos/src/talos-sessions/runner/store";

const home = process.argv[2];
if (!home) throw new Error("runner.ts needs its home folder as its argument");

// Only the mod and the runner hold a link secret, in memory. The checks need
// one to act as a session whose secret leaked, so this runner alone saves them,
// in its throwaway home. The runner logs each check-in just after it makes the
// secret, so it's saved by then.
const saveSecrets = () =>
  writeFileSync(join(home, "link-secrets.json"), JSON.stringify(Object.fromEntries([...heldSessions].map(([name, { link }]) => [name, link.secret]))), { mode: 0o600 });

await runSessionRunner({
  home,
  log: {
    event: (line) => {
      console.log(line);
      saveSecrets();
    },
    detail: () => {},
    warn: console.warn,
  },
  checkFolder: checkSessionFolder,
  kinds: OUTPUT_KINDS,
  proseTurn: PROSE_TURN,
  handoff: HANDOFF,
  replyLength: REPLY_LENGTH,
});
