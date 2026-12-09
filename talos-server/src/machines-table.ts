import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, GetCommand, PutCommand, ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { DocumentClient } from "./dynamo";

export type MachineRecord = {
  machineId: string;
  machineName: string;
  ownerPersonId: string;
  keyHash: string;
  pairedAtMs: number;
};

export const createMachinesTable = (documentClient: DocumentClient, tableName: string) => ({
  saveMachine: async (machine: MachineRecord): Promise<void> => {
    await documentClient.send(new PutCommand({ TableName: tableName, Item: machine }));
  },

  // A consistent read, so a machine paired a moment ago is never read as
  // missing (and cut off by the keep-alive tick's check).
  findMachine: async (machineId: string): Promise<MachineRecord | null> => {
    const result = await documentClient.send(new GetCommand({ TableName: tableName, Key: { machineId }, ConsistentRead: true }));
    // Every item in this table is written by saveMachine.
    return (result.Item as MachineRecord | undefined) ?? null;
  },

  // Only the name, and only while the machine exists, so a rename racing a
  // remove can't bring the machine (and its key) back. False when it's gone.
  renameMachine: async (machineId: string, machineName: string): Promise<boolean> => {
    const rename = new UpdateCommand({
      TableName: tableName,
      Key: { machineId },
      UpdateExpression: "SET machineName = :machineName",
      ConditionExpression: "attribute_exists(machineId)",
      ExpressionAttributeValues: { ":machineName": machineName },
    });
    try {
      await documentClient.send(rename);
      return true;
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  },

  removeMachine: async (machineId: string): Promise<void> => {
    await documentClient.send(new DeleteCommand({ TableName: tableName, Key: { machineId } }));
  },

  // One person's machines. One page of a scan holds 1 MB, far more machines
  // than this will have. A consistent read, so a scan just after a pair,
  // rename or remove sees it: the server keeps the result and reuses it until
  // the next write.
  // shortcut: a scan reads every person's rows; add an index on ownerPersonId
  // once there are thousands of machines.
  listOwnMachines: async (personId: string): Promise<MachineRecord[]> => {
    const result = await documentClient.send(
      new ScanCommand({
        TableName: tableName,
        ConsistentRead: true,
        FilterExpression: "ownerPersonId = :personId",
        ExpressionAttributeValues: { ":personId": personId },
      }),
    );
    return (result.Items as MachineRecord[] | undefined) ?? [];
  },
});

export type MachinesTable = ReturnType<typeof createMachinesTable>;
