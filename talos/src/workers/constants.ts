import { join } from "node:path";
import { TALOS_FOLDER } from "../constants";
import { EDIT_TOOLS, READ_TOOLS } from "../talos-workers";

// Each worker's slot (a lock file and its record) and the ended list. Private.
export const WORKERS_FOLDER = join(TALOS_FOLDER, "workers");
export const ENDED_FILE = join(WORKERS_FOLDER, "ended.jsonl");
export const ENDED_LOCK_FILE = join(WORKERS_FOLDER, "ended.lock");
export const slotLockFile = (slot: number): string => join(WORKERS_FOLDER, `slot-${slot}.lock`);
export const slotRecordFile = (slot: number): string => join(WORKERS_FOLDER, `slot-${slot}.json`);

// At most this many workers run at once on a machine.
export const SLOT_COUNT = 4;

// What a worker may use. No set runs commands (v1).
export const PERMISSION_SETS = { read: READ_TOOLS, edit: EDIT_TOOLS } as const;
export type PermissionSet = keyof typeof PERMISSION_SETS;

// What --model takes: one of Claude Code's aliases, or a full model id.
export const MODEL_ALIASES = ["sonnet", "opus", "haiku", "fable"] as const;
export const FULL_MODEL_ID = /^claude-[a-z0-9-]+$/;
// What --effort takes, as Claude Code names them.
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

export const DEFAULT_TIMEOUT_MS = 30 * 60_000;
export const MAX_TIMEOUT_MS = 2 * 60 * 60_000;
// The sweep kills a worker this long after its timeout, in case its own
// talos is stuck and never did.
export const DEADLINE_GRACE_MS = 60_000;
// How often the running talos sweeps (talos connect).
export const SWEEP_EVERY_MS = 120_000;
// How long `talos workers <name> stop` waits for the worker's talos to end it
// before ending its processes itself.
export const STOP_WAIT_MS = 5000;
export const STOP_CHECK_EVERY_MS = 100;

// The ended list: the newest shown, and the file cut down to the newest kept
// once it's over the trim size.
export const ENDED_SHOWN = 200;
export const ENDED_TRIM_AT = 1000;
export const ENDED_KEPT = 500;

// Random letters after the folder's name in a worker's default name.
export const NAME_SUFFIX_LENGTH = 4;
// A turned-down call's input, cut to this in the report.
export const TURNED_DOWN_INPUT_CHARS = 200;
