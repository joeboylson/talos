// Everything a tool call would do, for the person who may allow it. It's whole
// or it's null, never cut: a call that can't be shown can't be allowed.
import { showHidden } from "./clean";
import { COPIED_LIMITS as LIMITS } from "./limits";
import { isPlainObject, jsonByteLength, type CallDetail } from "./shapes";

type Call = { tool: string; input: unknown };

// Every part of its input, whatever the tool: one left out could change what it does.
export const describeCall = ({ tool, input }: Call): CallDetail[] | null => {
  if (!isPlainObject(input) || showHidden(tool).length > LIMITS.maxNameTextLength) return null;
  return Object.entries(input).map(([name, value]) => ({
    name: showHidden(name),
    text: showHidden(typeof value === "string" ? value : JSON.stringify(value, null, 2)),
  }));
};

// Each call's details, oldest first, while they fit one session's share of the
// list. One that doesn't fit is null until those before it are answered.
// shortcut: a call too big on its own can only be denied. Fetch its details
// separately, as images are, if that gets in the way.
export const describeCalls = (calls: readonly Call[]): (CallDetail[] | null)[] =>
  calls.reduce<{ left: number; described: (CallDetail[] | null)[] }>(
    ({ left, described }, call) => {
      const details = describeCall(call);
      const size = details ? jsonByteLength(details) : 0;
      return size <= left ? { left: left - size, described: [...described, details] } : { left, described: [...described, null] };
    },
    { left: LIMITS.maxCallDetailsBytes, described: [] },
  ).described;
