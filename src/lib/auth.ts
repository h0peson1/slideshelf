import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { db } from "./db";
import {
  SESSION_COOKIE_NAME,
  signSessionJwt,
  verifySessionToken,
  type SessionPayload,
  type UserRole,
} from "./session-token";

export type { SessionPayload, UserRole };
export { verifySessionToken };

/**
 * Hashes a plaintext password using bcrypt
 */
export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

/**
 * Compares plaintext password against hashed password
 */
export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

/**
 * Creates an encrypted JWT session cookie
 */
export async function createSession(user: SessionPayload): Promise<string> {
  const token = await signSessionJwt(user);

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7, // 7 days
  });

  return token;
}

/**
 * Validates an existing SessionPayload against the authoritative database user record.
 * Rejects sessions when the user is deleted, role changed/revoked, or tokenVersion bumped.
 */
export async function validateSessionAgainstDb(
  payload: SessionPayload,
  findUserById: (id: string) => Promise<{
    id: string;
    name: string;
    email: string;
    role: UserRole;
    tokenVersion: number;
  } | null> = (id) => db.user.findUnique({ where: { id } }),
): Promise<SessionPayload | null> {
  const user = await findUserById(payload.id);
  if (!user) {
    return null;
  }

  if (user.role !== payload.role) {
    return null;
  }

  if ((user.tokenVersion ?? 1) !== payload.tokenVersion) {
    return null;
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion ?? 1,
  };
}

/**
 * Verifies and reads session from request cookies (Server Components & Server Actions),
 * revalidating role and tokenVersion against the authoritative database record.
 */
export async function getSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const payload = await verifySessionToken(token);
  if (!payload) return null;

  return validateSessionAgainstDb(payload);
}

/**
 * Clears the session cookie on logout
 */
export async function destroySession(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}
