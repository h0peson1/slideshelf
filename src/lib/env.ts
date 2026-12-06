const PLACEHOLDER_SECRETS = new Set([
  "your-super-secret-auth-key-change-this-in-production",
  "slideshelf-default-secret-fallback-minimum-32-chars-long",
  "slideshelf-storage-token-secret-fallback-minimum-32-chars",
  "slideshelf-local-dev-secret-key-2026-very-secure-32chars",
  "changeme",
  "secret",
]);

const MIN_AUTH_SECRET_LENGTH = 32;

/**
 * Validates and returns the required AUTH_SECRET from environment variables.
 * Throws a generic configuration error when missing, placeholder, or too short.
 */
export function getAuthSecret(): string {
  const raw = process.env.AUTH_SECRET?.trim() ?? "";

  if (!raw || raw.length < MIN_AUTH_SECRET_LENGTH) {
    throw new Error(
      `Server configuration error: AUTH_SECRET must be at least ${MIN_AUTH_SECRET_LENGTH} characters.`,
    );
  }

  if (PLACEHOLDER_SECRETS.has(raw.toLowerCase()) && isProductionEnvironment()) {
    throw new Error(
      "Server configuration error: AUTH_SECRET cannot use a placeholder or example value in production.",
    );
  }

  if (
    raw.toLowerCase() === "your-super-secret-auth-key-change-this-in-production" ||
    raw.toLowerCase() === "changeme" ||
    raw.toLowerCase() === "secret"
  ) {
    throw new Error(
      "Server configuration error: AUTH_SECRET cannot use a placeholder value.",
    );
  }

  return raw;
}

export function getAuthSecretBytes(): Uint8Array {
  return new TextEncoder().encode(getAuthSecret());
}

export function getStorageTokenSecretBytes(): Uint8Array {
  return new TextEncoder().encode(`${getAuthSecret()}::storage-token-v1`);
}

export function isProductionEnvironment(): boolean {
  return (
    process.env.NODE_ENV === "production" ||
    Boolean(process.env.VERCEL) ||
    Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME)
  );
}

/**
 * Local JSON/demo database fallback is only permitted in explicitly designated
 * local development environments — never in production or serverless runtimes.
 */
export function isLocalDemoModeAllowed(): boolean {
  if (isProductionEnvironment()) {
    return false;
  }

  return (
    process.env.NODE_ENV === "development" &&
    process.env.ENABLE_LOCAL_DEMO_DB === "true"
  );
}
