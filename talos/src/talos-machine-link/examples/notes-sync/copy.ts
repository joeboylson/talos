// The pure part of notes-sync: the hub's copy of the notes, built from what
// the laptop sends, and how it compares with the laptop's.
export type Note = { name: string; text: string };
export type HubCopy = Readonly<Record<string, string>>;

// The laptop sends its list of note names as one latest message, and the notes
// themselves as a feed. A name that's no longer listed is gone.
export const applyToCopy = (copy: HubCopy, message: Record<string, unknown>): HubCopy => {
  if (message.type === "index" && Array.isArray(message.names)) {
    const names = message.names as string[];
    return Object.fromEntries(Object.entries(copy).filter(([name]) => names.includes(name)));
  }
  if (message.type === "notes" && Array.isArray(message.notes)) {
    const notes = message.notes as Note[];
    return { ...copy, ...Object.fromEntries(notes.map(({ name, text }) => [name, text])) };
  }
  return copy;
};

export const countInSync = (copy: HubCopy, notes: readonly Note[]): number => notes.filter(({ name, text }) => copy[name] === text).length;

export const isInSync = (copy: HubCopy, notes: readonly Note[]): boolean =>
  countInSync(copy, notes) === notes.length && Object.keys(copy).length === notes.length;

export const describeCopy = (copy: HubCopy, notes: readonly Note[]): string =>
  `the hub has ${countInSync(copy, notes)} of ${notes.length} notes as they are on the laptop`;
