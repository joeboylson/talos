// The pure part of deliveries: how a route's stops are kept, and a
// dispatcher's board built from what reaches it.
export type Stop = { stop: string; status: string };

// A stop's newest status replaces its older one, in the order stops were
// first reported.
export const mergeStops = (kept: Stop[], added: Stop[]): Stop[] =>
  added.reduce(
    (stops, update) =>
      stops.some(({ stop }) => stop === update.stop) ? stops.map((kept) => (kept.stop === update.stop ? update : kept)) : [...stops, update],
    kept,
  );

// Keyed by "courier/route".
export type Board = ReadonlyMap<string, Stop[]>;
export type DispatchMessage =
  | { type: "route"; courier: string; route: string; stops: Stop[] }
  | { type: "route-done"; courier: string; route: string };

export const applyToBoard = (board: Board, message: DispatchMessage): Board => {
  const key = `${message.courier}/${message.route}`;
  if (message.type === "route-done") return new Map([...board].filter(([routeKey]) => routeKey !== key));
  return new Map([...board, [key, mergeStops(board.get(key) ?? [], message.stops)]]);
};

export const describeBoard = (board: Board): string[] =>
  [...board].flatMap(([routeKey, stops]) => [routeKey, ...stops.map(({ stop, status }) => `  ${stop.padEnd(10)} ${status}`)]);
