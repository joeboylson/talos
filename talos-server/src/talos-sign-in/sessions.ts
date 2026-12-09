import { buildCookie, buildExpiredCookie, cookieName, readCookie } from "./cookies";
import { createSessionToken, isClaimStillValid, readSessionClaim, type Person, type StoredSignIn } from "./session-token";

// A signed-in person plus when their session expires and the sign-out count
// it was made under, so a long-lived connection can be closed once the
// session would no longer be accepted.
export type SignedInPerson = Person & { expiresAtMs: number; signOutCount: number };

export type SessionOptions = {
  // The site's own origin. An https one makes every cookie Secure and
  // __Host-; a trusted request must come from exactly this origin.
  siteOrigin: string;
  sessionSecret: string;
  sessionCookieName: string;
  sessionLifetimeMs: number;
  findSignIn: (signInId: string) => Promise<StoredSignIn | null>;
};

export const createSessions = ({ siteOrigin, sessionSecret, sessionCookieName, sessionLifetimeMs, findSignIn }: SessionOptions) => {
  const isSecure = siteOrigin.startsWith("https:");
  const fullCookieName = cookieName(sessionCookieName, isSecure);

  const readPerson = async (request: Request): Promise<SignedInPerson | null> => {
    const sessionToken = readCookie(request.headers.get("cookie"), fullCookieName);
    const claim = readSessionClaim(sessionToken, sessionSecret, Date.now());
    if (!claim) return null;
    if (!isClaimStillValid(claim, await findSignIn(claim.signInId))) return null;
    const { personId, signInId, displayName, expiresAtMs, signOutCount } = claim;
    return { personId, signInId, displayName, expiresAtMs, signOutCount };
  };

  // Anything that changes something needs a session AND a request sent by the
  // site's own page, so another site can't use someone's cookie to act for them.
  const readTrustedPerson = async (request: Request): Promise<SignedInPerson | null> => {
    const isFromOwnPage = request.headers.get("origin") === siteOrigin;
    return isFromOwnPage ? readPerson(request) : null;
  };

  // signOutCount: the sign-in's count now, so the next sign out ends this session.
  const startSessionCookie = (person: Person, signOutCount: number): string => {
    const times = { expiresAtMs: Date.now() + sessionLifetimeMs, signOutCount };
    const sessionToken = createSessionToken(person, times, sessionSecret);
    return buildCookie(fullCookieName, sessionToken, { maxAgeMs: sessionLifetimeMs, isSecure });
  };

  const endSessionCookie = (): string => buildExpiredCookie(fullCookieName, isSecure);

  return { readPerson, readTrustedPerson, startSessionCookie, endSessionCookie };
};

export type Sessions = ReturnType<typeof createSessions>;
