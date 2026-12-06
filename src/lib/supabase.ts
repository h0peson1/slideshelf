import { createClient } from "@supabase/supabase-js";

function getSupabaseCredentials() {
  if (typeof window !== "undefined") {
    throw new Error("Security error: Supabase admin client must never run in the browser.");
  }

  const supabaseUrl = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ""
  ).trim();
  const supabaseServiceRoleKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY || ""
  ).trim();

  return { supabaseUrl, supabaseServiceRoleKey };
}

function isValidSupabaseUrl(rawUrl: string): boolean {
  const lower = rawUrl.toLowerCase();
  if (
    !lower ||
    lower.includes("your-project-id") ||
    lower.includes("your-project.supabase.co")
  ) {
    return false;
  }

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:") {
      return Boolean(parsed.hostname);
    }
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isValidServiceKey(rawKey: string): boolean {
  const lower = rawKey.toLowerCase();
  if (
    !lower ||
    rawKey.length < 20 ||
    lower.includes("your-supabase-service-role-key") ||
    lower.includes("your-service-role-key")
  ) {
    return false;
  }
  return true;
}

export function isSupabaseConfigured(): boolean {
  const { supabaseUrl, supabaseServiceRoleKey } = getSupabaseCredentials();
  return (
    isValidSupabaseUrl(supabaseUrl) && isValidServiceKey(supabaseServiceRoleKey)
  );
}

export function assertSupabaseConfigured(): {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
} {
  const { supabaseUrl, supabaseServiceRoleKey } = getSupabaseCredentials();
  if (
    !isValidSupabaseUrl(supabaseUrl) ||
    !isValidServiceKey(supabaseServiceRoleKey)
  ) {
    throw new Error(
      "Server configuration error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured.",
    );
  }
  return { supabaseUrl, supabaseServiceRoleKey };
}

/**
 * Server-only Supabase admin client using the Service Role / Secret Key.
 * This client bypasses RLS and has full administrative control over PostgreSQL and Storage.
 * NEVER import this file into Client Components.
 */
export function getSupabaseAdmin() {
  if (!isSupabaseConfigured()) {
    return null;
  }

  const { supabaseUrl, supabaseServiceRoleKey } = getSupabaseCredentials();
  return createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
