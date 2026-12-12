// A path from someone's machine (/Users/…, /home/…, /Volumes/…, /tmp/…, /var/…,
// /root/…, /opt/…, C:\… or C:/…, ~/…) means nothing to anyone else and can leak
// who or where. The lookbehinds keep a path inside a URL or a word
// ("https://x.com/home/a", "and/home/") from matching.
const MACHINE_PATH = /(?<![\w.~/-])(?:\/(?:Users|home|private|Volumes|tmp|var|root|opt|mnt)\/[^\s"'`)\]>,;]+|~\/[^\s"'`)\]>,;]*)|(?<!\w)[A-Za-z]:[\\/][^\s"'`)\]>,;]*/;

// The first machine path in the text, or undefined when there is none.
export const findMachinePath = (text: string): string | undefined => MACHINE_PATH.exec(text)?.[0];

// A reason to keep on the board: one that names a machine path (a refused report
// says which) is kept without it, so the refusal doesn't store what it refused.
export const keptReason = (text: string): string => (findMachinePath(text) === undefined ? text : "it named a path on one machine");
