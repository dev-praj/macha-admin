import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

export const configMissing = !url || !anonKey;
export const supabase = createClient(url || "https://missing.invalid", anonKey || "missing-anon-key");
export const requireMfa = import.meta.env.VITE_REQUIRE_MFA === "true";

export type NotificationRow = {
  id: string;
  title: string;
  body: string;
  sent_by: string;
  created_at: string;
};

export type NotificationLog = {
  notification_id: string | null;
  sent_by_email: string;
  recipient_count: number;
  failed_count: number;
};

export type SendResult = {
  ok: true;
  notification_id: string;
  sent: number;
  success: number;
  failed: number;
  invalid_removed: number;
};
