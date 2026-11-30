// Paths shown in a terminal. A folder's name can hold characters that move the
// cursor, hide text or reverse it, so those are shown as \u{...} instead.
const HIDDEN_CHARACTERS = /[\p{DI}\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/gu;

export const showPath = (path: string): string => path.replace(HIDDEN_CHARACTERS, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`);

// One word in a shell, whatever it holds: quoted, with each ' closed, escaped
// and opened again. Hidden characters stay escaped, so that path has to be
// typed by hand.
export const quoteForShell = (path: string): string => `'${showPath(path).replaceAll("'", `'\\''`)}'`;
