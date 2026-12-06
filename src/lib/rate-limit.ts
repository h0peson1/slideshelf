import crypto from "crypto";
import { getSupabaseAdmin, isSupabaseConfigured } from "./supabase";

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
};

type MemoryRecord = {
  attempts: number;
  windowStartMs: number;
  blockedUntilMs: number;
};

const IP_MAX_ATTEMPTS = 15;
const ACCOUNT_MAX_ATTEMPTS = 5;
const WINDOW_SECONDS = 15 * 60;
const BLOCK_SECONDS = 15 * 60;

const globalForRateLimit = globalThis as unknown as {
  __slideshelf_rate_limit?: Map<string, MemoryRecord>;
};

function getMemoryStore(): Map<string, MemoryRecord> {
  if (!globalForRateLimit.__slideshelf_rate_limit) {
    globalForRateLimit.__slideshelf_rate_limit = new Map<string, MemoryRecord>();
  }
  return globalForRateLimit.__slideshelf_rate_limit;
}

export function clearMemoryRateLimitsForTesting(): void {
  getMemoryStore().clear();
}

function hashIdentifier(prefix: "ip" | "acct", value: string): string {
  const digest = crypto
    .createHash("sha256")
    .update(`${prefix}:${value.trim().toLowerCase()}`)
    .digest("hex");
  return `${prefix}:${digest}`;
}

export function extractClientIp(headers: Headers): string {
  const vercelForwarded = headers.get("x-vercel-forwarded-for");
  if (vercelForwarded) {
    const first = vercelForwarded.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) return first;
  }

  return "unknown";
}

function checkMemoryRateLimit(
  key: string,
  maxAttempts: number,
  windowSeconds: number,
  blockSeconds: number,
  nowMs = Date.now(),
): RateLimitResult {
  const store = getMemoryStore();

  // Opportunistic pruning to keep memory bounded
  if (store.size > 1000) {
    const cutoff = nowMs - Math.max(windowSeconds, blockSeconds) * 1000;
    for (const [k, rec] of store.entries()) {
      if (rec.windowStartMs < cutoff && rec.blockedUntilMs < nowMs) {
        store.delete(k);
      }
    }
  }

  const existing = store.get(key);
  if (existing && existing.blockedUntilMs > nowMs) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((existing.blockedUntilMs - nowMs) / 1000),
      ),
    };
  }

  const windowMs = windowSeconds * 1000;
  if (!existing || nowMs - existing.windowStartMs >= windowMs) {
    store.set(key, {
      attempts: 1,
      windowStartMs: nowMs,
      blockedUntilMs: 0,
    });
    return {
      allowed: true,
      remaining: Math.max(0, maxAttempts - 1),
      retryAfterSeconds: 0,
    };
  }

  const nextAttempts = existing.attempts + 1;
  if (nextAttempts > maxAttempts) {
    const blockedUntilMs = nowMs + blockSeconds * 1000;
    store.set(key, {
      attempts: nextAttempts,
      windowStartMs: existing.windowStartMs,
      blockedUntilMs,
    });
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: blockSeconds,
    };
  }

  store.set(key, {
    attempts: nextAttempts,
    windowStartMs: existing.windowStartMs,
    blockedUntilMs: 0,
  });

  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - nextAttempts),
    retryAfterSeconds: 0,
  };
}

export type RateLimitClientLike = {
  rpc: (
    fn: string,
    params: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>;
};

async function checkSingleKey(
  key: string,
  maxAttempts: number,
  clientOverride?: RateLimitClientLike | null,
): Promise<RateLimitResult> {
  const client =
    clientOverride !== undefined
      ? clientOverride
      : isSupabaseConfigured()
        ? getSupabaseAdmin()
        : null;

  if (client) {
    try {
      const { data, error } = await client.rpc(
        "check_and_increment_login_rate_limit",
        {
          p_key: key,
          p_max_attempts: maxAttempts,
          p_window_seconds: WINDOW_SECONDS,
          p_block_seconds: BLOCK_SECONDS,
        },
      );

      if (!error && data) {
        const row = Array.isArray(data) ? data[0] : data;
        if (row && typeof row.allowed === "boolean") {
          return {
            allowed: row.allowed,
            remaining: typeof row.remaining === "number" ? row.remaining : 0,
            retryAfterSeconds:
              typeof row.retry_after_seconds === "number"
                ? row.retry_after_seconds
                : 0,
          };
        }
      }

      if (error) {
        console.error(
          "Supabase rate-limit RPC error; using fallback limiter:",
          error.message ?? error.code ?? "unknown",
        );
      }
    } catch (err) {
      console.error("Rate-limit RPC exception; using fallback limiter:", err);
    }
  }

  return checkMemoryRateLimit(key, maxAttempts, WINDOW_SECONDS, BLOCK_SECONDS);
}

/**
 * Enforces brute-force protection across both client IP and account identifier.
 */
export async function checkLoginRateLimit(
  ip: string,
  email: string,
  options?: { client?: RateLimitClientLike | null },
): Promise<RateLimitResult> {
  const ipKey = hashIdentifier("ip", ip || "unknown");
  const acctKey = hashIdentifier("acct", email);

  const ipResult = await checkSingleKey(ipKey, IP_MAX_ATTEMPTS, options?.client);
  if (!ipResult.allowed) {
    return ipResult;
  }

  const acctResult = await checkSingleKey(
    acctKey,
    ACCOUNT_MAX_ATTEMPTS,
    options?.client,
  );
  if (!acctResult.allowed) {
    return acctResult;
  }

  return {
    allowed: true,
    remaining: Math.min(ipResult.remaining, acctResult.remaining),
    retryAfterSeconds: 0,
  };
}

/**
 * Clears the account-level counter after successful authentication.
 */
export async function resetLoginRateLimit(
  email: string,
  options?: { client?: RateLimitClientLike | null },
): Promise<void> {
  const acctKey = hashIdentifier("acct", email);
  getMemoryStore().delete(acctKey);

  const client =
    options?.client !== undefined
      ? options.client
      : isSupabaseConfigured()
        ? getSupabaseAdmin()
        : null;

  if (client) {
    try {
      await client.rpc("reset_login_rate_limit", { p_key: acctKey });
    } catch {
      // Non-fatal if RPC is not yet migrated
    }
  }
}
