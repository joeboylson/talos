import { LIMITS } from "talos-shared";

export const canSendMessage = (typedText: string, imageCount: number): boolean =>
  typedText.trim() !== "" || imageCount > 0;

// Enter sends; Shift+Enter starts a new line.
export const isSendKey = ({ key, shiftKey }: { key: string; shiftKey: boolean }): boolean => key === "Enter" && !shiftKey;

// One bad image doesn't lose the rest: those that prepared, and the first problem.
export const settledImages = <T>(results: PromiseSettledResult<T>[]): { added: T[]; problem: string | null } => {
  const failed = results.find((result) => result.status === "rejected");
  return {
    added: results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : [])),
    problem: failed ? (failed.reason instanceof Error ? failed.reason.message : "Couldn't add that image") : null,
  };
};

export const takeImagesThatFit = <T>(files: T[], attachedCount: number): T[] =>
  files.slice(0, Math.max(0, LIMITS.maxImagesPerMessage - attachedCount));
