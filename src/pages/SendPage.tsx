import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { MachaLogo } from "../components/Brand";
import {
  ArrowUpRightIcon,
  BellIcon,
  CheckIcon,
  LockIcon,
  MonitorIcon,
  PhoneIcon,
  SendIcon,
  ShieldIcon,
  SparklesIcon,
} from "../components/Icons";
import { supabase } from "../supabase";
import type { SendResult } from "../supabase";
import { functionError } from "../utils";

type BroadcastTemplate = {
  id: string;
  label: string;
  title: string;
  body: string;
};

const STARTER_TEMPLATES: BroadcastTemplate[] = [
  {
    id: "update",
    label: "App update",
    title: "New Macha update available",
    body: "A fresh Macha update is live with smoother voice replies and faster performance. Update when ready!",
  },
  {
    id: "ai-online",
    label: "Macha AI ready",
    title: "Macha AI is back online",
    body: "Macha AI services have been restarted and are ready for your chats. Hop back in anytime.",
  },
  {
    id: "maintenance",
    label: "Maintenance",
    title: "Quick service tune-up",
    body: "We are running brief maintenance on Macha services over the next few minutes. Everything will be right back.",
  },
];

const HOURLY_QUOTA = 10;

type SendReceipt = {
  sent: number;
  failed: number;
  invalidRemoved: number;
  title: string;
};

export function SendPage({
  onExpired,
  onDenied,
  pendingActivations,
  onRefreshOverview,
}: {
  onExpired: () => Promise<void>;
  onDenied: () => Promise<void>;
  pendingActivations: number | null;
  onRefreshOverview: () => Promise<void>;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const prefill = (location.state as { prefillTitle?: string; prefillBody?: string } | null) ?? null;

  const [title, setTitle] = useState(prefill?.prefillTitle ?? "");
  const [body, setBody] = useState(prefill?.prefillBody ?? "");
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [previewPlatform, setPreviewPlatform] = useState<"android" | "windows">("android");
  const [expandedPreview, setExpandedPreview] = useState(true);
  const [hourlyUsed, setHourlyUsed] = useState<number | null>(null);
  const [errorNotice, setErrorNotice] = useState("");
  const [receipt, setReceipt] = useState<SendReceipt | null>(null);
  /* [Design Change 8] Purely visual animation key so live preview copy fades/slides smoothly when text changes */
  const [previewAnimKey, setPreviewAnimKey] = useState(0);
  const hasMountedPreview = useRef(false);
  const inFlight = useRef(false);

  const titleCount = Array.from(title).length;
  const bodyCount = Array.from(body).length;
  const valid =
    title.trim().length > 0 &&
    titleCount <= 65 &&
    body.trim().length > 0 &&
    bodyCount <= 240;

  useEffect(() => {
    if (prefill?.prefillTitle || prefill?.prefillBody) {
      setTitle(prefill.prefillTitle ?? "");
      setBody(prefill.prefillBody ?? "");
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.pathname, navigate, prefill?.prefillBody, prefill?.prefillTitle]);

  /* [Design Change 8] Trigger subtle fade/slide animation on preview text after short typing pause */
  useEffect(() => {
    if (!hasMountedPreview.current) {
      hasMountedPreview.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      setPreviewAnimKey((tick) => tick + 1);
    }, 110);
    return () => window.clearTimeout(timer);
  }, [title, body, previewPlatform]);

  const loadHourlyQuota = useCallback(async () => {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count, error } = await supabase
      .from("notification_send_log")
      .select("id", { count: "exact", head: true })
      .gte("created_at", oneHourAgo);
    if (!error && typeof count === "number") {
      setHourlyUsed(count);
      return;
    }
    const { count: fallbackCount, error: fallbackError } = await supabase
      .from("notification_send_logs")
      .select("id", { count: "exact", head: true })
      .gte("created_at", oneHourAgo);
    if (!fallbackError && typeof fallbackCount === "number") {
      setHourlyUsed(fallbackCount);
    }
  }, []);

  useEffect(() => {
    void loadHourlyQuota();
  }, [loadHourlyQuota]);

  async function send() {
    if (inFlight.current || !valid) return;
    inFlight.current = true;
    setBusy(true);
    setErrorNotice("");
    setReceipt(null);
    const sentTitle = title.trim();
    try {
      const { data, error } = await supabase.functions.invoke<SendResult>("send-notification", {
        body: { title, body },
      });
      if (error) {
        const detail = await functionError(error);
        if (detail.status === 401) {
          setErrorNotice("Your session expired. Sign in again.");
          await onExpired();
          navigate("/login", { replace: true });
          return;
        }
        if (detail.status === 403) {
          if (/origin|allowed/i.test(detail.message)) {
            throw new Error(
              "The notification service rejected this site. Check that its exact origin is set in Supabase ALLOWED_ORIGIN.",
            );
          }
          if (/two-step verification/i.test(detail.message)) throw new Error(detail.message);
          await onDenied();
          navigate("/login", { replace: true });
          return;
        }
        if (detail.status === 429) throw new Error("Limit reached, try again later.");
        if (detail.status === 400) {
          throw new Error(detail.message || "Check the title and message lengths, then try again.");
        }
        if (detail.network) {
          throw new Error(
            "Could not reach the notification service. Check your connection and the Supabase ALLOWED_ORIGIN setting.",
          );
        }
        throw new Error("The notification could not be sent. Try again in a moment.");
      }

      if (!data?.ok) throw new Error("The notification service returned an unexpected response.");
      setReceipt({
        sent: data.sent ?? data.success ?? 0,
        failed: data.failed ?? 0,
        invalidRemoved: data.invalid_removed ?? 0,
        title: sentTitle,
      });
      setTitle("");
      setBody("");
      setConfirmOpen(false);
      void loadHourlyQuota();
      void onRefreshOverview();
    } catch (error) {
      setErrorNotice(
        error instanceof Error ? error.message : "The notification could not be sent. Try again.",
      );
      setConfirmOpen(false);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function applyTemplate(template: BroadcastTemplate) {
    setTitle(Array.from(template.title).slice(0, 65).join(""));
    setBody(Array.from(template.body).slice(0, 240).join(""));
    setErrorNotice("");
    setReceipt(null);
  }

  function clearDraft() {
    setTitle("");
    setBody("");
    setErrorNotice("");
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && valid && !busy) {
      event.preventDefault();
      setConfirmOpen(true);
    }
  }

  const nowTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
    new Date(),
  );
  /* [Design Change 5] Threshold classes shift counters to honey near limit and danger at limit */
  const titleTone = titleCount >= 65 ? "full" : titleCount >= 54 ? "warn" : "ok";
  const bodyTone = bodyCount >= 240 ? "full" : bodyCount >= 205 ? "warn" : "ok";
  const quotaRemaining = hourlyUsed === null ? null : Math.max(HOURLY_QUOTA - hourlyUsed, 0);

  return (
    <section className="page">
      <div className="page-head">
        <div>
          <p className="kicker">BROADCAST STUDIO / 01</p>
          {/* [Design Change 3] White-to-mint gradient text styling class on main heading */}
          <h1 className="hero-gradient-title">Send a notification</h1>
          <p className="intro">
            Compose one clear broadcast for Macha users across Android push and Windows desktop.
          </p>
        </div>
        {/* [Design Change 7] Soft pulsing live dot on Admin verified badge */}
        <span className="admin-tag">
          <span className="live-dot" />
          <span>Admin verified</span>
        </span>
      </div>

      <div className="telemetry-strip" aria-label="Operational status">
        {/* [Design Change 7] Honey accent class on rate-limit stat card + gradient progress fill */}
        <div className="telemetry-card quota-card">
          <div className="telemetry-head">
            <span className="telemetry-label">Hourly rate limit</span>
            <BellIcon className="icon-xs telemetry-icon honey" />
          </div>
          <div className="telemetry-value">
            {hourlyUsed === null ? (
              <span className="honey-accent-text">Up to {HOURLY_QUOTA} / hr</span>
            ) : (
              <>
                <strong className="honey-accent-text">{hourlyUsed}</strong>
                <span className="telemetry-sub">of {HOURLY_QUOTA} used · {quotaRemaining} left</span>
              </>
            )}
          </div>
          <progress
            className="meter-progress rate-limit-progress"
            max={HOURLY_QUOTA}
            value={hourlyUsed ?? 0}
          />
        </div>

        <Link to="/activation-requests" className="telemetry-card interactive">
          <div className="telemetry-head">
            <span className="telemetry-label">Macha AI queue</span>
            <SparklesIcon className="icon-xs telemetry-icon" />
          </div>
          <div className="telemetry-value">
            <strong>{pendingActivations === null ? "—" : pendingActivations}</strong>
            <span className="telemetry-sub">
              {pendingActivations === 0
                ? "All requests resolved"
                : "Pending activation requests"}
            </span>
          </div>
          <span className="telemetry-link">
            <span>Open queue</span>
            <ArrowUpRightIcon className="icon-xs" />
          </span>
        </Link>

        <div className="telemetry-card">
          <div className="telemetry-head">
            <span className="telemetry-label">Session policy</span>
            <LockIcon className="icon-xs telemetry-icon" />
          </div>
          <div className="telemetry-value">
            <strong>Ephemeral</strong>
            <span className="telemetry-sub">Auto sign-out on every refresh</span>
          </div>
          <span className="telemetry-pill">
            <ShieldIcon className="icon-xs" />
            <span>Memory-only token</span>
          </span>
        </div>
      </div>

      <div className="compose-grid">
        <section className="compose-card">
          <div className="section-head">
            <div>
              <p className="section-index">COMPOSE MESSAGE</p>
              <h2>Broadcast details</h2>
            </div>
            <span className="shortcut-hint">Ctrl + Enter to review</span>
          </div>

          {/* [Design Change 6] Pill template chips with lift & mint border on hover */}
          <div className="template-bar" aria-label="Quick message templates">
            <span className="template-label">Templates:</span>
            {STARTER_TEMPLATES.map((template) => (
              <button
                key={template.id}
                type="button"
                className="template-chip"
                onClick={() => applyTemplate(template)}
              >
                {template.label}
              </button>
            ))}
            {(title || body) && (
              <button type="button" className="template-chip ghost" onClick={clearDraft}>
                Clear
              </button>
            )}
          </div>

          <label className="field-label" htmlFor="notification-title">
            <span>Notification title</span>
            <span className={`counter ${titleTone}`} aria-live="polite">
              {titleCount} / 65
            </span>
          </label>
          <input
            id="notification-title"
            className="field-input"
            value={title}
            onKeyDown={handleComposerKeyDown}
            onChange={(event) => setTitle(Array.from(event.target.value).slice(0, 65).join(""))}
            placeholder="e.g. A quick update from Macha"
          />
          <progress className={`meter-progress slim ${titleTone}`} max={65} value={titleCount} />

          <label className="field-label message-label" htmlFor="notification-body">
            <span>Message body</span>
            <span className={`counter ${bodyTone}`} aria-live="polite">
              {bodyCount} / 240
            </span>
          </label>
          <textarea
            id="notification-body"
            className="field-input message-input"
            value={body}
            onKeyDown={handleComposerKeyDown}
            onChange={(event) => setBody(Array.from(event.target.value).slice(0, 240).join(""))}
            placeholder="Write a clear, helpful message for Macha users…"
          />
          <progress className={`meter-progress slim ${bodyTone}`} max={240} value={bodyCount} />

          {errorNotice && (
            <div className="notice error" role="alert" aria-live="polite">
              {errorNotice}
            </div>
          )}

          {receipt && (
            <div className="receipt-card" role="status" aria-live="polite">
              <div className="receipt-head">
                <span className="receipt-badge">
                  <CheckIcon className="icon-xs" />
                  <span>Broadcast delivered</span>
                </span>
                <span className="receipt-title">{receipt.title}</span>
              </div>
              <div className="receipt-stats">
                <div>
                  <strong>{receipt.sent}</strong>
                  <span>Delivered</span>
                </div>
                <div>
                  <strong>{receipt.failed}</strong>
                  <span>Failed</span>
                </div>
                <div>
                  <strong>{receipt.invalidRemoved}</strong>
                  <span>Stale tokens removed</span>
                </div>
              </div>
            </div>
          )}

          <div className="form-actions">
            <div className="audience-note">
              <span className="audience-kicker">Audience</span>
              <strong>All Android &amp; Windows devices</strong>
            </div>
            {/* [Design Change 4] Gradient fill, dark text, glow hover, 150ms scale press */}
            <button
              className="primary-button"
              type="button"
              disabled={!valid || busy}
              onClick={() => setConfirmOpen(true)}
            >
              <SendIcon className="icon-xs" />
              <span>Push notification</span>
            </button>
          </div>
        </section>

        <aside className="preview-column" aria-label="Live device preview">
          <div className="section-head">
            <div>
              <p className="section-index">LIVE PREVIEW</p>
              <h2>Device appearance</h2>
            </div>
            {/* [Design Change 7] Soft pulsing dot next to SYNCED */}
            <span className="preview-status">
              <span className="live-dot" />
              <span>SYNCED</span>
            </span>
          </div>

          <div className="preview-tabs" role="tablist" aria-label="Preview platform">
            <button
              type="button"
              role="tab"
              aria-selected={previewPlatform === "android"}
              className={previewPlatform === "android" ? "preview-tab active" : "preview-tab"}
              onClick={() => setPreviewPlatform("android")}
            >
              <PhoneIcon className="icon-xs" />
              <span>Android</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={previewPlatform === "windows"}
              className={previewPlatform === "windows" ? "preview-tab active" : "preview-tab"}
              onClick={() => setPreviewPlatform("windows")}
            >
              <MonitorIcon className="icon-xs" />
              <span>Windows</span>
            </button>
          </div>

          {previewPlatform === "android" ? (
            /* [Design Change 8] Glassmorphic phone frame & smooth fade/slide preview copy */
            <div className="phone-preview">
              <div className="phone-notch" aria-hidden="true" />
              <div className="phone-status">
                <span>{nowTime}</span>
                <span aria-hidden="true">5G · 94%</span>
              </div>
              <div className="phone-clock" aria-hidden="true">
                <strong>{nowTime}</strong>
                <span>Macha Lock Screen</span>
              </div>
              <article className={`push-preview${expandedPreview ? " expanded" : ""}`}>
                <div className="preview-brand">
                  <MachaLogo size="xs" />
                  <span>MACHA</span>
                  <span className="preview-dot">•</span>
                  <time>now</time>
                  <button
                    type="button"
                    className="preview-expand"
                    onClick={() => setExpandedPreview((prev) => !prev)}
                  >
                    {expandedPreview ? "Less" : "More"}
                  </button>
                </div>
                <div key={`android-${previewAnimKey}`} className="preview-copy-animate">
                  <strong>{title || "Your notification title"}</strong>
                  <p className={expandedPreview ? "" : "clamped"}>
                    {body || "Your message will appear here as soon as you start typing."}
                  </p>
                </div>
              </article>
            </div>
          ) : (
            /* [Design Change 8] Glassmorphic Windows toast stage & smooth fade/slide preview copy */
            <div className="windows-stage">
              <div className="windows-toast">
                <div className="windows-toast-top">
                  <MachaLogo size="xs" />
                  <span>Macha Desktop</span>
                  <time>Just now</time>
                </div>
                <div key={`windows-${previewAnimKey}`} className="windows-toast-body preview-copy-animate">
                  <strong>{title || "Your notification title"}</strong>
                  <p>{body || "Your Windows tray toast preview updates live as you type."}</p>
                </div>
                <div className="windows-toast-actions" aria-hidden="true">
                  <span>Open Macha</span>
                  <span>Dismiss</span>
                </div>
              </div>
            </div>
          )}

          <p className="preview-caption">
            Updates live as you compose. Exact rendering varies slightly by OS version.
          </p>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        busy={busy}
        title={title}
        body={body}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void send()}
      />
    </section>
  );
}

function ConfirmDialog({
  open,
  busy,
  title,
  body,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  busy: boolean;
  title: string;
  body: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  if (!open) return null;
  return (
    <dialog
      ref={dialogRef}
      className="confirm-dialog"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-copy"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <div className="confirm-brand">
        <MachaLogo size="sm" />
        <p className="kicker">CONFIRM BROADCAST</p>
      </div>
      <h2 id="confirm-title">Push this notification to all Macha users?</h2>
      <p className="confirm-sub">
        This triggers an immediate FCM push to Android devices and a live Realtime toast on Windows.
      </p>
      <div id="confirm-copy" className="confirm-message">
        <strong>{title}</strong>
        <p>{body}</p>
      </div>
      <div className="dialog-actions">
        <button className="quiet-button" type="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button className="primary-button" type="button" disabled={busy} onClick={onConfirm}>
          {busy ? (
            <>
              <span className="btn-spinner" />
              <span>Sending…</span>
            </>
          ) : (
            <>
              <SendIcon className="icon-xs" />
              <span>Send now</span>
            </>
          )}
        </button>
      </div>
    </dialog>
  );
}
