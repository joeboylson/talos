// recipe-box's live check: a real worker given too little time is stopped by
// the timeout, soon after it.
// Run: make live-examples LIVE_ONLY=recipe-box (MODE=record also saves the run).
import { checker } from "../kit/live";
import { runExampleWorker } from "../kit/run-example";
import { RECIPE_BOX } from "./view";

// Asked to stop, Claude Code has a few seconds before it's killed.
const STOP_GRACE_SECONDS = 4;
const { check, done } = checker();
const { result } = await runExampleWorker(import.meta.dir, RECIPE_BOX);
check("it was stopped by the timeout", result.outcome === "stopped" && result.cause === "timeout", `${result.outcome} ${result.cause ?? ""}`);
check("soon after the time ran out", result.seconds <= RECIPE_BOX.timeoutMs / 1000 + STOP_GRACE_SECONDS, `${result.seconds}s`);
done();
