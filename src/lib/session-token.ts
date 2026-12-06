import { SignJWT, jwtVerify } from "jose";
import { getAuthSecretBytes } from "./env";

export type UserRole = "STUDENT" | "COURSE_REP";

export type SessionPayload = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  tokenVersion: number;
};

export const SESSION_COOKIE_NAME = "slideshelf_session";
const SESSION_ISSUER = "slideshelf";
const SESSION_AUDIENCE = "slideshelf:session";

export async function signSessionJwt(user: SessionPayload): Promise<string> {
  return new SignJWT({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(SESSION_ISSUER)
    .setAudience(SESSION_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getAuthSecretBytes());
}

/**
 * Verifies a raw JWT string (used by middleware and server session readers).
 * Propagates configuration errors if AUTH_SECRET is missing or invalid.
 */
export async function verifySessionToken(
  token: string,
): Promise<SessionPayload | null> {
  const secretBytes = getAuthSecretBytes();

  try {
    const { payload } = await jwtVerify(token, secretBytes, {
      algorithms: ["HS256"],
      issuer: SESSION_ISSUER,
      audience: SESSION_AUDIENCE,
    });

    if (
      typeof payload.id !== "string" ||
      typeof payload.name !== "string" ||
      typeof payload.email !== "string" ||
      (payload.role !== "STUDENT" && payload.role !== "COURSE_REP") ||
      typeof payload.tokenVersion !== "number"
    ) {
      return null;
    }

    return {
      id: payload.id,
      name: payload.name,
      email: payload.email,
      role: payload.role,
      tokenVersion: payload.tokenVersion,
    };
  } catch {
    return null;
  }
}
