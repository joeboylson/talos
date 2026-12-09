import { isSameSecret, signText } from "./secrets";

export type Person = { personId: string; signInId: string; displayName: string };

// What a session cookie says: who, when it ends, and the sign-in's
// sign-out count when it was made. Signing out everywhere adds one to the
// count, which ends every older session, even a copied cookie, whatever any
// clock says.
type SessionClaim = Person & SessionTimes;

export type SessionTimes = { expiresAtMs: number; signOutCount: number };

// What the program has stored for a sign-in: whose it is, and how many times
// it has signed out everywhere (missing means 0).
export type StoredSignIn = { personId: string; signOutCount?: number };

// A session is "<payload>.<signature>". Only the server knows the signing
// secret, so a browser can't make or change one.
export const createSessionToken = (person: Person, times: SessionTimes, sessionSecret: string): string => {
  const payloadText = Buffer.from(JSON.stringify({ ...person, ...times })).toString("base64url");
  return `${payloadText}.${signText(payloadText, sessionSecret)}`;
};

const parseJsonOrNull = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const isSessionClaim = (value: unknown): value is SessionClaim => {
  const isObject = typeof value === "object" && value !== null;
  return (
    isObject &&
    typeof Reflect.get(value, "personId") === "string" &&
    typeof Reflect.get(value, "signInId") === "string" &&
    typeof Reflect.get(value, "displayName") === "string" &&
    typeof Reflect.get(value, "expiresAtMs") === "number" &&
    Number.isSafeInteger(Reflect.get(value, "signOutCount"))
  );
};

export const readSessionClaim = (sessionToken: string | null, sessionSecret: string, nowMs: number): SessionClaim | null => {
  const [payloadText, signature, ...extraParts] = sessionToken?.split(".") ?? [];
  if (!payloadText || !signature || extraParts.length > 0) return null;
  if (!isSameSecret(signature, signText(payloadText, sessionSecret))) return null;

  const payload = parseJsonOrNull(Buffer.from(payloadText, "base64url").toString());
  if (!isSessionClaim(payload)) return null;
  if (payload.expiresAtMs <= nowMs) return null;
  const { personId, signInId, displayName, signOutCount, expiresAtMs } = payload;
  return { personId, signInId, displayName, signOutCount, expiresAtMs };
};

// A signed cookie alone isn't enough: its sign-in must still exist, belong to
// the same person, and not have been signed out since the cookie was made.
export const isClaimStillValid = (claim: SessionClaim, signIn: StoredSignIn | null): boolean =>
  signIn !== null && signIn.personId === claim.personId && claim.signOutCount === (signIn.signOutCount ?? 0);
