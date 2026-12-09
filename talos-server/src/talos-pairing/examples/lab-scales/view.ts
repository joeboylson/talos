// The pure part of lab-scales: the lab's record of who did what, one line each.
export type LabEvent =
  | { kind: "code"; scale: string }
  | { kind: "entered"; who: string; scale: string; result: "linked" | "no-such-code" }
  | { kind: "collect"; scale: string; result: "key" | "not-approved" }
  | { kind: "wait"; minutes: number };

export const describeEvent = (event: LabEvent): string => {
  if (event.kind === "code") return `${event.scale} shows a code`;
  if (event.kind === "wait") return `... ${event.minutes} minutes later`;
  if (event.kind === "entered") return `${event.who} enters ${event.scale}'s code: ${event.result}`;
  return `${event.scale} asks for its key: ${event.result}`;
};

// The record's summary: which technician each scale now belongs to.
export const ownersOf = (events: LabEvent[]): Record<string, string> =>
  Object.fromEntries(events.flatMap((event) => (event.kind === "entered" && event.result === "linked" ? [[event.scale, event.who]] : [])));
