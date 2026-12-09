// No 0/O or 1/I, so a code read off a screen can't be mistyped.
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_GROUP_LENGTH = 4;
const CODE_LENGTH = CODE_GROUP_LENGTH * 2;

const formatCode = (letters: string): string => `${letters.slice(0, CODE_GROUP_LENGTH)}-${letters.slice(CODE_GROUP_LENGTH)}`;

// The alphabet has 32 letters, which divides 256 evenly, so every letter is
// equally likely.
export const buildCode = (randomBytes: Uint8Array): string => {
  const letters = [...randomBytes.slice(0, CODE_LENGTH)].map((randomByte) => CODE_ALPHABET[randomByte % CODE_ALPHABET.length]);
  return formatCode(letters.join(""));
};

// Accepts what someone types: any case, with or without the dash or spaces.
export const normalizeCode = (typedCode: string): string => formatCode(typedCode.toUpperCase().replace(/[^A-Z0-9]/g, ""));

export const createCode = (): string => buildCode(crypto.getRandomValues(new Uint8Array(CODE_LENGTH)));
