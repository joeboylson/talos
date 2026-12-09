import { LIMITS } from "./limits";
// Identifiers name things the same way everywhere (see docs/GLOSSARY.md):
// talos:machines:work-mac. The page address (/machines/work-mac) and the
// command (talos machines work-mac) are the same parts with other separators.

const IDENTIFIER_ROOT = "talos";
const IDENTIFIER_SEPARATOR = ":";
const FALLBACK_NAME = "unnamed";

export const buildIdentifier = (parts: string[]): string => [IDENTIFIER_ROOT, ...parts].join(IDENTIFIER_SEPARATOR);

export const buildPagePath = (parts: string[]): string => `/${parts.map(encodeURIComponent).join("/")}`;

// Turns any text (a computer's name, a folder's name) into a name that's safe
// in identifiers, page addresses and commands: "Joe's MacBook Pro.local" → "joes-macbook-pro".
export const toIdentifierName = (text: string): string => {
  const withoutLocalSuffix = text.replace(/\.local$/i, "");
  const identifierName = withoutLocalSuffix
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, LIMITS.maxIdentifierLength)
    .replace(/-+$/, "");
  return identifierName || FALLBACK_NAME;
};

// A name already in identifier form ("fix-login"), so it can't carry path
// pieces like "../.." or anything else unexpected into a command or a path.
export const isIdentifierName = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && toIdentifierName(value) === value;

// The name shortened to leave room for its number, so a name already at the
// longest an identifier may be is still one with the number on.
const numberedName = (wantedName: string, number: number): string => {
  const suffix = `-${number}`;
  const base = wantedName.slice(0, LIMITS.maxIdentifierLength - suffix.length).replace(/-+$/, "");
  return `${base}${suffix}`;
};

// Names are unique among siblings: a second "work-mac" becomes "work-mac-2".
export const pickUniqueName = (wantedName: string, takenNames: string[]): string => {
  const takenNameSet = new Set(takenNames);
  if (!takenNameSet.has(wantedName)) return wantedName;
  const firstFreeNumber = Array.from({ length: takenNames.length + 1 }, (_, index) => index + 2).find(
    (number) => !takenNameSet.has(numberedName(wantedName, number)),
  );
  return numberedName(wantedName, firstFreeNumber ?? takenNames.length + 2);
};

// A session's name, only ever shown, so it can be any text but control,
// invisible format and line or paragraph separator characters, with no spaces
// at either end. talos-sessions keeps a copy of this rule.
const UNSHOWN_CHARACTER = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
export const isSessionNameText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= LIMITS.maxNameTextLength && value.trim() === value && !UNSHOWN_CHARACTER.test(value);

// What was typed, as a session's name ("" if nothing is left).
export const toSessionName = (text: string): string => text.replace(new RegExp(`${UNSHOWN_CHARACTER.source}+`, "gu"), " ").trim().slice(0, LIMITS.maxNameTextLength).trim();

// A shown image's id: the id its output was given. It names a file on the
// machine, so nothing else may pass.
export const isImageId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
