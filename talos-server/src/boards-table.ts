import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand, paginateScan } from "@aws-sdk/lib-dynamodb";
import type { DocumentClient } from "./dynamo";

// One row per board. The board itself is kept as JSON text, so DynamoDB never
// sees its nesting or empty strings. `version` goes up by one on every save,
// and a save only lands on the version it read: two writers can't both win.
// shortcut: a row holds 400 KB at most, and a board keeps every report (up to
// 4 KB each, in its assignment) and every visit, so it fills after a hundred or
// so worker steps (a few dozen tasks), and then saves are refused as "full";
// split tasks into rows of their own (board id + task id) before boards get that big.
export type BoardRecord = {
  boardId: string;
  boardName: string;
  ownerPersonId: string;
  version: number;
  boardJson: string;
  createdAtMs: number;
  // Talos's own, beside the board: its managers and the questions from its
  // reports, as JSON. Missing on a board that never had any.
  managersJson?: string;
  questionsJson?: string;
};

const isClash = (error: unknown): boolean => error instanceof ConditionalCheckFailedException;
const isTooBig = (error: unknown): boolean => error instanceof Error && error.name === "ValidationException" && /item size/i.test(error.message);

// "clash": someone else saved since the version read (or the board is gone).
// "full": the row would be over DynamoDB's item size.
export type SaveResult = "saved" | "clash" | "full";

export const createBoardsTable = (documentClient: DocumentClient, tableName: string) => {
  const scanBoards = async (filter: { FilterExpression?: string; ExpressionAttributeValues?: Record<string, string> }): Promise<BoardRecord[]> => {
    const pages = paginateScan({ client: documentClient }, { TableName: tableName, ConsistentRead: true, ...filter });
    const records: BoardRecord[] = [];
    for await (const page of pages) records.push(...((page.Items as BoardRecord[] | undefined) ?? []));
    return records;
  };

  return {
    // False when a board with that id is there already.
    addBoard: async (record: BoardRecord): Promise<boolean> => {
      const add = new PutCommand({ TableName: tableName, Item: record, ConditionExpression: "attribute_not_exists(boardId)" });
      try {
        await documentClient.send(add);
        return true;
      } catch (error) {
        if (isClash(error)) return false;
        throw error;
      }
    },

    // A consistent read, so a change always starts from the newest version.
    findBoard: async (boardId: string): Promise<BoardRecord | null> => {
      const result = await documentClient.send(new GetCommand({ TableName: tableName, Key: { boardId }, ConsistentRead: true }));
      // Every item in this table is written by addBoard or saveBoard.
      return (result.Item as BoardRecord | undefined) ?? null;
    },

    // Saves the record as version readVersion + 1. On a clash, read again.
    saveBoard: async (record: BoardRecord, readVersion: number): Promise<SaveResult> => {
      const save = new PutCommand({
        TableName: tableName,
        Item: { ...record, version: readVersion + 1 },
        ConditionExpression: "version = :readVersion",
        ExpressionAttributeValues: { ":readVersion": readVersion },
      });
      try {
        await documentClient.send(save);
        return "saved";
      } catch (error) {
        if (isClash(error)) return "clash";
        if (isTooBig(error)) return "full";
        throw error;
      }
    },

    // Every page of the scan: a page holds 1 MB, which a few big boards fill.
    // shortcut: a scan reads every person's rows (and each board whole); keep
    // names and owners in an index once there are thousands of boards.
    listOwnBoards: (personId: string): Promise<BoardRecord[]> => scanBoards({ FilterExpression: "ownerPersonId = :personId", ExpressionAttributeValues: { ":personId": personId } }),

    // Everyone's, for the server's own sweep.
    listAllBoards: (): Promise<BoardRecord[]> => scanBoards({}),
  };
};

export type BoardsTable = ReturnType<typeof createBoardsTable>;
