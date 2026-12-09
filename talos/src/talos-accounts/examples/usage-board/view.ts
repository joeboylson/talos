// The pure part: the board as lines, as of a time.
import { windowAt, type UsageCheck } from "../../index";
import { clockText, limitText } from "../kit/kit";

export const boardLines = (names: readonly string[], check: UsageCheck, nowMs: number): string[] =>
  names.flatMap((name) => {
    const usage = check.usage[name];
    const problem = check.problems[name];
    const limits = usage ? Object.entries(usage.limits).map(([limit, window]) => `  ${limitText(limit, windowAt(window, nowMs), nowMs)}`) : ["  no usage yet"];
    const stale = problem ? [`  ! ${problem}${usage ? `; numbers from ${clockText(usage.readAtMs)}` : ""}`] : [];
    return [name, ...limits, ...stale, ""];
  });
