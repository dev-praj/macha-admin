import { useEffect, useState } from "react";

export type ThemeMode = "dark" | "light";

const THEME_KEY = "macha_admin_theme";

function getInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "dark";
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // Ignore storage access errors.
  }
  return "dark";
}

export function useTheme(): [ThemeMode, () => void] {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", theme === "dark" ? "#0b110d" : "#f3f5f0");
    }
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Ignore storage errors.
    }
  }, [theme]);

  const toggle = () => setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  return [theme, toggle];
}

export function formatRelativeTime(iso: string): string {
  const timestamp = new Date(iso).getTime();
  if (Number.isNaN(timestamp)) return "";
  const diffSeconds = Math.round((Date.now() - timestamp) / 1000);
  if (diffSeconds < 45) return "just now";
  if (diffSeconds < 3600) return `${Math.floor(diffSeconds / 60)}m ago`;
  if (diffSeconds < 86_400) return `${Math.floor(diffSeconds / 3600)}h ago`;
  if (diffSeconds < 604_800) return `${Math.floor(diffSeconds / 86_400)}d ago`;
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(timestamp));
}

export function formatFullDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export async function copyText(value: string): Promise<boolean> {
  if (!value) return false;
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

export async function functionError(
  error: unknown,
): Promise<{ status?: number; message: string; network: boolean }> {
  const context = (error as { context?: unknown } | null)?.context;
  const message = error instanceof Error ? error.message : "";
  if (context instanceof Response) {
    let payload: { error?: unknown } = {};
    try {
      payload = (await context.clone().json()) as { error?: unknown };
    } catch {
      /* Non-JSON response. */
    }
    return {
      status: context.status,
      message: typeof payload.error === "string" ? payload.error : "",
      network: false,
    };
  }
  const network =
    (error as { name?: string } | null)?.name === "FunctionsFetchError" ||
    error instanceof TypeError ||
    /fetch|network|cors/i.test(message);
  return { message: "", network };
}
