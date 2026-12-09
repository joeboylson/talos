// The pure part of office-printers: what the admin's log says for each try.
export type Printer = { name: string; network: string };

const WHY = {
  "too-many-from-source": "its network already has its share waiting",
  "too-many-waiting": "the office already has as many waiting as it takes",
} as const;

export type StartOutcome = { ok: true; code: string } | { ok: false; reason: keyof typeof WHY };

export const describeStart = (printer: Printer, outcome: StartOutcome): string =>
  outcome.ok
    ? `${printer.network.padEnd(9)} ${printer.name.padEnd(20)} shows a code`
    : `${printer.network.padEnd(9)} ${printer.name.padEnd(20)} turned away: ${WHY[outcome.reason]}`;
