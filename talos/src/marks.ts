// Talos's three marks in the terminal, as on the page (see docs/UI_RULES.md):
// not started (or offline), in progress, and done (or ready).
import { GROUP_OF_STATE, type SessionState, type SessionStateGroup } from "talos-shared";

export const MARKS = { none: "░", doing: "▒", done: "█" } as const;
export const LOGO = `${MARKS.none}${MARKS.doing}${MARKS.done}`;

// The page's own pace.
export const LOADING_STEP_MS = 329;
// The logo, with its marks moving along it. A word beside it says what's loading.
export const loadingMarks = (step: number): string => {
  const start = step % LOGO.length;
  return LOGO.slice(start) + LOGO.slice(0, start);
};

export type MarkColor = "yellow" | "blue" | "green";
export const GROUP_MARKS: Record<SessionStateGroup, { mark: string; color: MarkColor }> = {
  "Needs you": { mark: MARKS.done, color: "yellow" },
  Working: { mark: MARKS.doing, color: "blue" },
  Ready: { mark: MARKS.done, color: "green" },
};
export const markOfState = (state: SessionState) => GROUP_MARKS[GROUP_OF_STATE[state]];
