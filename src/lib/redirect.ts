const SAFE_DUMMY_ORIGIN = "https://slideshelf.local";

/**
 * Validates that a redirect target is a safe internal application path.
 * Rejects external URLs, protocol-relative URLs, dangerous schemes,
 * backslashes, control characters, and malformed/encoded bypasses.
 */
export function sanitizeRedirectPath(
  raw: string | null | undefined,
  fallback = "/rep",
): string {
  if (typeof raw !== "string") {
    return fallback;
  }

  const candidate = raw.trim();
  if (!candidate) {
    return fallback;
  }

  // Reject control characters or whitespace inside the target
  if (/[\x00-\x1f\x7f\s]/.test(candidate)) {
    return fallback;
  }

  // Reject backslashes and protocol-relative prefixes early
  if (candidate.includes("\\") || !candidate.startsWith("/") || candidate.startsWith("//")) {
    return fallback;
  }

  // Check single-decoded form against encoded bypasses (e.g. /%2f/evil.com, /%5cevil)
  try {
    const decoded = decodeURIComponent(candidate);
    if (
      decoded.includes("\\") ||
      decoded.startsWith("//") ||
      /[\x00-\x1f\x7f]/.test(decoded)
    ) {
      return fallback;
    }
  } catch {
    return fallback;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate, SAFE_DUMMY_ORIGIN);
  } catch {
    return fallback;
  }

  if (
    parsed.origin !== SAFE_DUMMY_ORIGIN ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    !parsed.pathname.startsWith("/") ||
    parsed.pathname.startsWith("//")
  ) {
    return fallback;
  }

  // Avoid redirecting back into auth/API endpoints after sign-in
  if (
    parsed.pathname === "/login" ||
    parsed.pathname.startsWith("/api/")
  ) {
    return fallback;
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}
