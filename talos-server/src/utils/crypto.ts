import { createHash, timingSafeEqual } from "node:crypto";

// Compares in constant time so a secret can't be guessed one character at a time.
export const isSameSecret = (given: string, expected: string): boolean => {
  const givenBytes = Buffer.from(given);
  const expectedBytes = Buffer.from(expected);
  const hasSameLength = givenBytes.length === expectedBytes.length;
  return hasSameLength && timingSafeEqual(givenBytes, expectedBytes);
};

export const hashSecret = (secret: string): string => createHash("sha256").update(secret).digest("hex");
