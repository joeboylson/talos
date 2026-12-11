import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { DocumentClient } from "./dynamo";

// One row per way a person signs in, pointing at the person. A person is just
// the personId their sign-ins share, so linking a second account later is
// one more row.
// signOutCount counts each sign out everywhere; a session made under an
// older count no longer counts, which ends every session for that sign-in at
// once. Missing means 0.
export type SignInRecord = {
  signInId: string;
  personId: string;
  displayName: string;
  linkedAtMs: number;
  signOutCount?: number;
};

export const createSignInsTable = (documentClient: DocumentClient, tableName: string) => ({
  findSignIn: async (signInId: string): Promise<SignInRecord | null> => {
    const result = await documentClient.send(new GetCommand({ TableName: tableName, Key: { signInId }, ConsistentRead: true }));
    // Every item in this table is written by saveSignIn.
    return (result.Item as SignInRecord | undefined) ?? null;
  },

  // Only a sign-in not saved yet, so two first sign-ins at once can't make
  // two people. False when it was already there; that row is left as it was.
  saveSignIn: async (signIn: SignInRecord): Promise<boolean> => {
    const save = new PutCommand({ TableName: tableName, Item: signIn, ConditionExpression: "attribute_not_exists(signInId)" });
    try {
      await documentClient.send(save);
      return true;
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  },

  // Added in the table in one step, so two sign-outs at once both count.
  endSessions: async (signInId: string): Promise<void> => {
    await documentClient.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { signInId },
        UpdateExpression: "ADD signOutCount :one",
        ConditionExpression: "attribute_exists(signInId)",
        ExpressionAttributeValues: { ":one": 1 },
      }),
    );
  },
});

export type SignInsTable = ReturnType<typeof createSignInsTable>;
