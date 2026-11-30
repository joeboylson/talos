// The questions talos asks a person at a terminal, drawn by Clack. Callers ask
// only when a person is there (see docs/CLI_RULES.md); every question also has
// a flag or name that answers it. Ctrl-C or Esc answers no.
import { confirm, isCancel, select, text } from "@clack/prompts";

// Whether a question can be asked: typed on stdin, and shown on stderr.
export const isPersonThere = (): boolean => process.stdin.isTTY === true && process.stderr.isTTY === true;

// Where a question is drawn: stderr for a command whose stdout is its answer.
type AskOutput = NodeJS.WriteStream;

type YesNoOptions = { output?: AskOutput; active?: string; inactive?: string };
export const askYesNo = async (message: string, initialValue: boolean, options: YesNoOptions = {}): Promise<boolean> => {
  const answer = await confirm({ message, initialValue, ...options });
  return !isCancel(answer) && answer;
};

export type Choice<T> = { value: T; label: string; hint?: string };

// The value chosen, or null if the person backed out.
export const askChoice = async <T>(message: string, choices: readonly Choice<T>[], output: AskOutput = process.stdout): Promise<T | null> => {
  const answer = await select<T>({ message, options: choices.map((choice) => ({ ...choice })) as never, output });
  return isCancel(answer) ? null : (answer as T);
};

// The text typed, or null if the person backed out. problemWith names what's
// wrong with an answer, and Clack asks again until it has none.
export const askText = async (
  message: string,
  initialValue: string,
  problemWith: (typed: string) => string | null,
  output: AskOutput = process.stdout,
): Promise<string | null> => {
  const answer = await text({ message, initialValue, validate: (typed) => problemWith(typed ?? "") ?? undefined, output });
  return isCancel(answer) ? null : answer;
};
