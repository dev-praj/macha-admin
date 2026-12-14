import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

export const configMissing = !url || !anonKey;
export const requireMfa = import.meta.env.VITE_REQUIRE_MFA === "true";

const REFRESH_LOGOUT_FLAG = "macha_admin_refresh_logout";

/**
 * Remove any persisted Supabase auth entries from browser storage so sessions
 * never survive across a reload or tab restoration.
 */
export function purgeStoredAuthState(): void {
  if (typeof window === "undefined") return;
  try {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (!key) continue;
        if (
          key.startsWith("sb-") ||
          key.includes("supabase.auth") ||
          key.endsWith("-auth-token")
        ) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        storage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage access errors in locked-down browser contexts.
  }
}

export function markActiveSessionForRefreshNotice(active: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (active) {
      window.sessionStorage.setItem(REFRESH_LOGOUT_FLAG, "1");
    } else {
      window.sessionStorage.removeItem(REFRESH_LOGOUT_FLAG);
    }
  } catch {
    // Ignore storage access errors.
  }
}

export function consumeRefreshLogoutNotice(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const flagged = window.sessionStorage.getItem(REFRESH_LOGOUT_FLAG) === "1";
    window.sessionStorage.removeItem(REFRESH_LOGOUT_FLAG);
    return flagged;
  } catch {
    return false;
  }
}

/**
 * Best-effort server logout triggered during pagehide/refresh so the access
 * token is revoked immediately without delaying browser navigation.
 */
export function revokeSessionOnUnload(accessToken?: string): void {
  purgeStoredAuthState();
  if (!accessToken || !url || !anonKey) return;
  try {
    void fetch(`${url.replace(/\/+$/, "")}/auth/v1/logout?scope=local`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        authorization: `Bearer ${accessToken}`,
      },
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Ignore network errors during page teardown.
  }
}

// Clear any legacy or cached Supabase auth keys before creating the client.
purgeStoredAuthState();

// Admin access is strictly memory-only: every page refresh logs out cleanly.
export const supabase = createClient(url || "https://missing.invalid", anonKey || "missing-anon-key", {
  auth: {
    persistSession: false,
    detectSessionInUrl: false,
    autoRefreshToken: true,
  },
});

export type NotificationRow = {
  id: string;
  title: string;
  body: string;
  sent_by: string;
  created_at: string;
};

export type NotificationLog = {
  notification_id: string | null;
  sent_by_email?: string;
  recipient_count: number;
  failed_count: number;
  invalid_removed?: number;
};

export type NotificationBackendLog = {
  notification_id: string | null;
  success_count: number;
  failure_count: number;
  invalid_removed: number;
  created_at?: string;
};

export type SendResult = {
  ok: true;
  notification_id: string;
  sent?: number;
  success?: number;
  failed: number;
  invalid_removed: number;
};

export type ActivationRequest = {
  id: string;
  user_id: string;
  email: string;
  avatar_url: string | null;
  status: "pending" | "activated" | "closed";
  created_at: string;
  resolved_at: string | null;
};
