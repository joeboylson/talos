// A path from someone's machine (/Users/…, /home/…, /private/…, C:\…, ~/…) means
// nothing to anyone else and can leak who or where. The lookbehinds keep a path
// inside a URL or a word ("https://x.com/home/a", "and/home/") from matching.
const MACHINE_PATH = /(?<![\w.~/-])(?:\/(?:Users|home|private)\/[^\s"'`)\]>,;]+|~\/[^\s"'`)\]>,;]*)|(?<!\w)[A-Za-z]:\\[^\s"'`)\]>,;]*/;

// The first machine path in the text, or undefined when there is none.
export const findMachinePath = (text: string): string | undefined => MACHINE_PATH.exec(text)?.[0];
