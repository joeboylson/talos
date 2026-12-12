import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, GetCommand, PutCommand, UpdateCommand, paginateScan } from "@aws-sdk/lib-dynamodb";
import type { DocumentClient } from "./dynamo";
import type { Pairing, PairingStore } from "./talos-pairing";

const MS_PER_SECOND = 1000;

// expiresAtS: when DynamoDB's own expiry (TTL) may delete the row, in the
// seconds it wants. It deletes late (up to days), so every read still checks
// expiresAtMs. A row has no approver field until someone enters its code.
type PairingRow<Approver> = Omit<Pairing<Approver>, "approver"> & { approver?: Approver; expiresAtS: number };

const toPairing = <Approver>({ expiresAtS: _expiresAtS, approver, ...pairing }: PairingRow<Approver>): Pairing<Approver> => ({
  ...pairing,
  approver: approver ?? null,
});

// Waiting pairings, shared by every server instance, so a machine can start
// pairing on one and its owner approve on another (as during a deploy).
// Approving and collecting each check and change the row in one conditional
// write, so two instances can't both approve a code or both hand out a key.
// Reads are consistent, so a pairing just started is found at once.
export const createPairingsTable = <Approver>(documentClient: DocumentClient, tableName: string): PairingStore<Approver> => {
  // False (or null) when the condition failed: the pairing was gone, taken or expired.
  const unlessConditionFailed = async <Result>(write: () => Promise<Result>, failed: Result): Promise<Result> => {
    try {
      return await write();
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return failed;
      throw error;
    }
  };

  return {
    // Every page: expired rows wait for DynamoDB's late expiry, so the table
    // can hold more than the waiting cap.
    list: async () => {
      const pages = paginateScan({ client: documentClient }, { TableName: tableName, ConsistentRead: true });
      const rows: PairingRow<Approver>[] = [];
      // Every item in this table is written by add.
      for await (const page of pages) rows.push(...((page.Items as PairingRow<Approver>[] | undefined) ?? []));
      return rows.map(toPairing);
    },

    find: async (pairingId) => {
      const result = await documentClient.send(new GetCommand({ TableName: tableName, Key: { pairingId }, ConsistentRead: true }));
      const row = result.Item as PairingRow<Approver> | undefined;
      return row ? toPairing(row) : null;
    },

    add: async ({ approver: _approver, ...pairing }) => {
      const row = { ...pairing, expiresAtS: Math.ceil(pairing.expiresAtMs / MS_PER_SECOND) };
      await documentClient.send(new PutCommand({ TableName: tableName, Item: row, ConditionExpression: "attribute_not_exists(pairingId)" }));
    },

    approve: (pairingId, approver, nowMs) =>
      unlessConditionFailed(async () => {
        await documentClient.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { pairingId },
            UpdateExpression: "SET approver = :approver",
            ConditionExpression: "attribute_exists(pairingId) AND attribute_not_exists(approver) AND expiresAtMs > :nowMs",
            ExpressionAttributeValues: { ":approver": approver, ":nowMs": nowMs },
          }),
        );
        return true;
      }, false),

    take: (pairingId, nowMs) =>
      unlessConditionFailed(async () => {
        const result = await documentClient.send(
          new DeleteCommand({
            TableName: tableName,
            Key: { pairingId },
            ConditionExpression: "attribute_exists(approver) AND expiresAtMs > :nowMs",
            ExpressionAttributeValues: { ":nowMs": nowMs },
            ReturnValues: "ALL_OLD",
          }),
        );
        const row = result.Attributes as PairingRow<Approver> | undefined;
        return row ? toPairing(row) : null;
      }, null),
  };
};
