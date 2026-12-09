// Reading every account's usage through the reader the program passes in.
import { HIDDEN_LOGIN } from "./constants";
import { LoginRefused, type Account, type Usage, type UsageReader } from "./usage";

// usage: the fresh read, or the last known one when a read failed (its reset
// times still say when the account frees up). problems: why a read failed.
// refused: accounts whose login was refused; leave them out of the choice,
// since an account with no usage on record counts as having room.
export type UsageCheck = { usage: Record<string, Usage>; problems: Record<string, string>; refused: string[] };

// A reader's error could quote a login (a URL, a header); none is ever passed on.
export const hideLogins = (text: string, accounts: readonly Account[]): string =>
  accounts.reduce((hidden, { token }) => (token === "" ? hidden : hidden.split(token).join(HIDDEN_LOGIN)), text);

type ReadResult = { name: string; usage: Usage } | { name: string; problem: string; isRefused: boolean };

export const checkUsage = async ({
  accounts,
  readUsage,
  lastKnown = {},
}: {
  accounts: readonly Account[];
  readUsage: UsageReader;
  lastKnown?: Readonly<Record<string, Usage>>;
}): Promise<UsageCheck> => {
  const results = await Promise.all(
    accounts.map((account): Promise<ReadResult> =>
      readUsage(account).then(
        (usage) => ({ name: account.name, usage }),
        (error: unknown) => ({
          name: account.name,
          problem: hideLogins(error instanceof Error ? error.message : String(error), accounts),
          isRefused: error instanceof LoginRefused,
        }),
      ),
    ),
  );
  const usageOf = (result: ReadResult): Usage | undefined => ("usage" in result ? result.usage : lastKnown[result.name]);
  return {
    usage: Object.fromEntries(results.flatMap((result) => {
      const usage = usageOf(result);
      return usage ? [[result.name, usage]] : [];
    })),
    problems: Object.fromEntries(results.flatMap((result) => ("problem" in result ? [[result.name, result.problem]] : []))),
    refused: results.flatMap((result) => ("isRefused" in result && result.isRefused ? [result.name] : [])),
  };
};
