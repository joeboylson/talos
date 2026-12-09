// How talos talks with a person: its questions, and what it says around them.
// A command draws them with Clack and prints the rest; the app (app/) shows
// them in itself, so both run the same code, with the same warnings and
// checks. Callers ask only when a person is there (see docs/CLI_RULES.md);
// every question also has a flag or name that answers it. Ctrl-C or Esc
// answers no.
import { confirm, isCancel, note, password, select, text } from "@clack/prompts";

// Where a question is drawn: stderr for a command whose stdout is its answer.
type AskOutput = NodeJS.WriteStream;

type YesNoOptions = { output?: AskOutput; active?: string; inactive?: string };
export type Choice<T> = { value: T; label: string; hint?: string };

export type Talk = {
  isPersonThere: () => boolean;
  askYesNo: (message: string, initialValue: boolean, options: YesNoOptions) => Promise<boolean>;
  askChoice: <T>(message: string, choices: readonly Choice<T>[], output: AskOutput) => Promise<T | null>;
  askText: (message: string, initialValue: string, problemWith: (typed: string) => string | null, output: AskOutput) => Promise<string | null>;
  // say: a command's answer. tell: a note or warning around it. showDetails:
  // what the next question is about.
  say: (text: string) => void;
  tell: (text: string) => void;
  showDetails: (text: string, title: string) => void;
};

const IN_TERMINAL: Talk = {
  // Typed on stdin, and shown on stderr.
  isPersonThere: () => process.stdin.isTTY === true && process.stderr.isTTY === true,
  askYesNo: async (message, initialValue, options) => {
    const answer = await confirm({ message, initialValue, ...options });
    return !isCancel(answer) && answer;
  },
  askChoice: async <T>(message: string, choices: readonly Choice<T>[], output: AskOutput) => {
    const answer = await select<T>({ message, options: choices.map((choice) => ({ ...choice })) as never, output });
    return isCancel(answer) ? null : (answer as T);
  },
  askText: async (message, initialValue, problemWith, output) => {
    const answer = await text({ message, initialValue, validate: (typed) => problemWith(typed ?? "") ?? undefined, output });
    return isCancel(answer) ? null : answer;
  },
  say: (said) => console.log(said),
  // Not console.error: Bun prints that in red, as if everything were an error.
  tell: (told) => void process.stderr.write(`${told}\n`),
  showDetails: (details, title) => note(details, title),
};

let talk = IN_TERMINAL;
// The app's own, until it's given back. Only the app calls this, once it has
// checked that it's in a real terminal.
export const talkThrough = (next: Talk): (() => void) => {
  talk = next;
  return () => void (talk = IN_TERMINAL);
};

export const isPersonThere = (): boolean => talk.isPersonThere();
export const say = (said: string): void => talk.say(said);
export const tell = (told: string): void => talk.tell(told);
export const showDetails = (details: string, title: string): void => talk.showDetails(details, title);

export const askYesNo = (message: string, initialValue: boolean, options: YesNoOptions = {}): Promise<boolean> => talk.askYesNo(message, initialValue, options);

// The value chosen, or null if the person backed out.
export const askChoice = <T>(message: string, choices: readonly Choice<T>[], output: AskOutput = process.stdout): Promise<T | null> =>
  talk.askChoice(message, choices, output);

// The text typed, or null if the person backed out. problemWith names what's
// wrong with an answer, and it's asked again until it has none.
export const askText = (
  message: string,
  initialValue: string,
  problemWith: (typed: string) => string | null,
  output: AskOutput = process.stdout,
): Promise<string | null> => talk.askText(message, initialValue, problemWith, output);

// Typed hidden, like a login, and only in a terminal: the app never asks for
// a secret, so this doesn't go through it. Null if the person backed out.
export const askSecret = async (message: string, problemWith: (typed: string) => string | null): Promise<string | null> => {
  const answer = await password({ message, validate: (typed) => problemWith((typed ?? "").trim()) ?? undefined, output: process.stderr });
  return isCancel(answer) ? null : answer.trim();
};
