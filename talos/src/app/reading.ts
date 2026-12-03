// How far someone has read of what a question is about. Its choices only come
// up after all of it, so nothing is allowed unread. The lines are wrapped here,
// not by the screen, so a key pressed before the first draw can't skip any.
export type Reading = { lines: readonly string[]; rows: number; offset: number; hasRead: boolean };

export const wrapText = (text: string, width: number): string[] => Bun.wrapAnsi(text, width, { hard: true, trim: false }).split("\n");

const lastOffset = ({ lines, rows }: Pick<Reading, "lines" | "rows">): number => Math.max(0, lines.length - rows);

type Asked = { details: string; message: string; hasReadDetails: boolean };
type Size = { width: number; rows: number };

// It starts at the top, unless it all fits, or only the message is new. Then
// it starts at the end, where the message is.
export const startReading = ({ details, message, hasReadDetails }: Asked, { width, rows }: Size): Reading => {
  const messageLines = wrapText(message, width);
  const lines = details ? [...wrapText(details.trimEnd(), width), "", ...messageLines] : messageLines;
  const hasRead = lines.length <= rows || (hasReadDetails && messageLines.length <= rows);
  return { lines, rows, offset: hasRead ? lastOffset({ lines, rows }) : 0, hasRead };
};

// At most a screenful at a time, so no line is jumped over.
export const readOn = (reading: Reading, by: number): Reading => {
  const step = Math.max(-reading.rows, Math.min(reading.rows, by));
  const offset = Math.max(0, Math.min(lastOffset(reading), reading.offset + step));
  return { ...reading, offset, hasRead: reading.hasRead || offset === lastOffset(reading) };
};

export const shownLines = ({ lines, rows, offset }: Reading): readonly string[] => lines.slice(offset, offset + rows);
export const linesLeft = ({ lines, rows, offset }: Reading): number => Math.max(0, lines.length - rows - offset);
