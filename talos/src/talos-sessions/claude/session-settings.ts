import { MOD_PLUGIN_ID } from "../constants";

// The --settings value every session gets. It adds to the person's own
// settings rather than replacing them, and outranks a project's, so a session
// can't write .claude/settings.local.json to switch talos off for the next
// session in its folder: hooks stay on, talos's mod stays enabled, and the env
// the mod reads stays as talos set it. handsOff: a full conversation is handed
// off, never compacted. It's a setting, not an env variable, which any Claude
// Code the session starts would get too. extra: a locked session's own
// settings, under talos-sessions' (which win where both name a key).
export const buildSessionSettings = (sessionEnv: Record<string, string>, handsOff = false, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    ...extra,
    disableAllHooks: false,
    enabledPlugins: { [MOD_PLUGIN_ID]: true },
    env: sessionEnv,
    ...(handsOff && { autoCompactEnabled: false }),
  });
