import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  BrowserRouter,
  Link,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { MfaFlow } from "./MfaFlow";
import { prepareMfa, type MfaStep } from "./mfa";
import {
  configMissing,
  requireMfa,
  supabase,
} from "./supabase";
import type { NotificationLog, NotificationRow, SendResult } from "./supabase";

type Gate =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "checking"; session: Session }
  | { status: "mfa"; session: Session; step: MfaStep }
  | { status: "mfa-error"; session: Session; message: string }
  | { status: "authorized"; session: Session };

function AppRouter() {
  const [gate, setGate] = useState<Gate>({ status: "loading" });
  const [accessDenied, setAccessDenied] = useState(false);
  const [loginMessage, setLoginMessage] = useState("");
  const denialInProgress = useRef(false);

  const authorize = useCallback(async (session: Session | null) => {
    if (!session) {
      setGate({ status: "anonymous" });
      return;
    }

    denialInProgress.current = false;
    setAccessDenied(false);
    setLoginMessage("");
    setGate({ status: "checking", session });
    try {
      const { data: profile, error } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", session.user.id)
        .maybeSingle();
      if (error) throw error;
      if (profile?.role !== "admin") {
        denialInProgress.current = true;
        setAccessDenied(true);
        await supabase.auth.signOut();
        setGate({ status: "anonymous" });
        return;
      }

      if (requireMfa) {
        try {
          const step = await prepareMfa();
          if (step) {
            setGate({ status: "mfa", session, step });
            return;
          }
        } catch {
          setGate({ status: "mfa-error", session, message: "Could not start two-step verification. Check your connection and try again." });
          return;
        }
      }
      setGate({ status: "authorized", session });
    } catch {
      await supabase.auth.signOut().catch(() => undefined);
      setGate({ status: "anonymous" });
      setLoginMessage("Could not verify admin access. Check your connection and sign in again.");
    }
  }, []);

  useEffect(() => {
    if (configMissing) return;
    let active = true;
    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") {
        window.setTimeout(() => { if (active) void authorize(session); }, 0);
      } else if (event === "SIGNED_OUT") {
        setGate({ status: "anonymous" });
        if (!denialInProgress.current) setAccessDenied(false);
      } else if (event === "TOKEN_REFRESHED" && session) {
        setGate((current) => current.status === "authorized"
          ? { status: "authorized", session }
          : current);
      }
    });
    return () => { active = false; authListener.subscription.unsubscribe(); };
  }, [authorize]);

  const signOut = useCallback(async () => {
    denialInProgress.current = false;
    setAccessDenied(false);
    await supabase.auth.signOut();
    setGate({ status: "anonymous" });
  }, []);

  const sessionExpired = useCallback(async () => {
    setLoginMessage("Your session expired. Sign in again.");
    await signOut();
  }, [signOut]);

  const deniedByServer = useCallback(async () => {
    denialInProgress.current = true;
    setAccessDenied(true);
    await supabase.auth.signOut();
    setGate({ status: "anonymous" });
  }, []);

  if (configMissing) {
    return <main className="config-page"><section className="config-card">
      <p className="kicker">MACHA / ADMIN</p><h1>Connect the console</h1>
      <p>Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to your local environment file, then restart the dev server.</p>
    </section></main>;
  }

  return <BrowserRouter>
    <Routes>
      <Route path="/login" element={<LoginRoute gate={gate} accessDenied={accessDenied} message={loginMessage} authorize={authorize} />} />
      <Route element={<ProtectedRoute gate={gate} onMfaVerified={authorize} />}>
        <Route element={<Shell gate={gate} onSignOut={signOut} />}>
          <Route path="/send" element={<SendPage onExpired={sessionExpired} onDenied={deniedByServer} />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/activation-requests" element={<ActivationRequestsPage />} />
        </Route>
      </Route>
      <Route path="/" element={<Navigate replace to={gate.status === "authorized" ? "/send" : "/login"} />} />
      <Route path="*" element={<Navigate replace to="/" />} />
    </Routes>
  </BrowserRouter>;
}

function LoginRoute({
  gate,
  accessDenied,
  message,
  authorize,
}: {
  gate: Gate;
  accessDenied: boolean;
  message: string;
  authorize: (session: Session | null) => Promise<void>;
}) {
  if (gate.status === "authorized") return <Navigate replace to="/send" />;
  if (gate.status === "loading" || gate.status === "checking") return <BusyPage text="Checking your access…" />;
  if (gate.status === "mfa") return <MfaFlow step={gate.step} onVerified={(session) => void authorize(session)} />;
  if (gate.status === "mfa-error") return <MfaError message={gate.message} />;
  return <LoginPage accessDenied={accessDenied} message={message} onSignedIn={authorize} />;
}

function ProtectedRoute({ gate, onMfaVerified }: { gate: Gate; onMfaVerified: (session: Session | null) => Promise<void> }) {
  const location = useLocation();
  if (gate.status === "loading" || gate.status === "checking") return <BusyPage text="Checking your access…" />;
  if (gate.status === "anonymous") return <Navigate replace to="/login" state={{ from: location.pathname }} />;
  if (gate.status === "mfa") return <MfaFlow step={gate.step} onVerified={(session) => void onMfaVerified(session)} />;
  if (gate.status === "mfa-error") return <MfaError message={gate.message} />;
  return <Outlet />;
}

function Shell({ gate, onSignOut }: { gate: Gate; onSignOut: () => Promise<void> }) {
  const location = useLocation();
  const current = location.pathname === "/history" ? "History" : location.pathname === "/activation-requests" ? "Activation requests" : "Send";
  return <div className="app-shell">
    <header className="topbar">
      <Link className="wordmark" to="/send"><span className="mark" aria-hidden="true">m</span><span>Macha <b>Admin</b></span></Link>
      <div className="topbar-right">
        <nav aria-label="Main navigation">
          <NavLink to="/send" className={({ isActive }) => isActive ? "nav-link active" : "nav-link"}>Send</NavLink>
          <NavLink to="/history" className={({ isActive }) => isActive ? "nav-link active" : "nav-link"}>History</NavLink>
          <NavLink to="/activation-requests" className={({ isActive }) => isActive ? "nav-link active" : "nav-link"}>Activation</NavLink>
        </nav>
        <span className="user-email">{gate.status === "authorized" ? gate.session.user.email : ""}</span>
        <button className="quiet-button" type="button" onClick={() => void onSignOut()}>Sign out</button>
      </div>
    </header>
    <main className="content" aria-label={`${current} notifications`}><Outlet /></main>
    <footer className="site-footer"><span>MACHA / BROADCAST CONSOLE</span><span>Access checked by Supabase</span></footer>
  </div>;
}

type ActivationRequest = {
  id: string;
  user_id: string;
  email: string;
  avatar_url: string | null;
  status: "pending" | "activated" | "closed";
  created_at: string;
  resolved_at: string | null;
};

function ActivationRequestsPage() {
  const [rows, setRows] = useState<ActivationRequest[]>([]);
  const [busy, setBusy] = useState(true);
  const [updating, setUpdating] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    const { data, error: queryError } = await supabase.from("macha_ai_activation_requests")
      .select("id,user_id,email,avatar_url,status,created_at,resolved_at")
      .order("created_at", { ascending: false });
    if (queryError) {
      setError("Could not load activation requests. Check your admin access and connection.");
    } else {
      setRows((data ?? []) as ActivationRequest[]);
    }
    setBusy(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function resolve(row: ActivationRequest, status: "activated" | "closed") {
    setUpdating(row.id);
    setError("");
    setNotice("");
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !sessionData.session) throw new Error("Your admin session expired. Sign in again.");
      const { error: updateError } = await supabase.from("macha_ai_activation_requests").update({
        status,
        resolved_at: new Date().toISOString(),
        resolved_by: sessionData.session.user.id,
      }).eq("id", row.id).eq("status", "pending");
      if (updateError) throw updateError;
      setNotice(status === "activated" ? `Marked ${row.email} as activated.` : `Closed the request from ${row.email}.`);
      await load();
    } catch {
      setError("Could not update this request. Refresh and try again.");
    } finally { setUpdating(null); }
  }

  const pending = rows.filter((row) => row.status === "pending").length;
  return <section className="page">
    <div className="page-head">
      <div><p className="kicker">SERVER SUPPORT / 01</p><h1>Macha AI activation</h1><p className="intro">Review user requests to restart the Macha AI service.</p></div>
      <button className="quiet-button" type="button" onClick={() => void load()} disabled={busy}>{busy ? "Refreshing…" : "Refresh"}</button>
    </div>
    <section className="history-card activation-card-list">
      <div className="history-head"><div><p className="section-index">REQUEST QUEUE</p><h2>Activation requests</h2></div><span className="history-count">{pending} pending · {rows.length} total</span></div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {notice && <p className="notice success" role="status">{notice}</p>}
      {busy && rows.length === 0 ? <div className="empty-state"><span className="spinner" />Loading requests…</div>
        : rows.length === 0 && !error ? <div className="empty-state"><strong>No activation requests</strong><span>Requests sent from Macha chat will appear here.</span></div>
        : <div className="activation-list">{rows.map((row) => <article className="activation-row" key={row.id}>
          <div className="request-avatar" aria-hidden="true"><span>{row.email.charAt(0).toUpperCase()}</span>{row.avatar_url && <img src={row.avatar_url} alt="" referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.hidden = true; }} />}</div>
          <div className="activation-details"><div className="activation-title"><strong>{row.email}</strong><span className={`status-pill ${row.status}`}>{row.status}</span></div><p>Requested {new Date(row.created_at).toLocaleString()}</p>{row.resolved_at && <p>Resolved {new Date(row.resolved_at).toLocaleString()}</p>}</div>
          {row.status === "pending" && <div className="activation-actions"><button className="quiet-button" type="button" disabled={updating === row.id} onClick={() => void resolve(row, "closed")}>Close</button><button className="primary-button" type="button" disabled={updating === row.id} onClick={() => void resolve(row, "activated")}>{updating === row.id ? "Saving…" : "Mark activated"}</button></div>}
        </article>)}</div>}
    </section>
  </section>;
}

function LoginPage({
  accessDenied,
  message,
  onSignedIn,
}: {
  accessDenied: boolean;
  message: string;
  onSignedIn: (session: Session | null) => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { data, error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (signInError) {
        const text = signInError.message.toLowerCase().includes("invalid login credentials")
          ? "Email or password is incorrect."
          : signInError.name === "AuthRetryableFetchError" || signInError.message.toLowerCase().includes("fetch")
            ? "Could not reach Supabase. Check your connection and try again."
            : "Sign-in failed. Check your details and try again.";
        setError(text);
      } else {
        await onSignedIn(data.session);
      }
    } catch {
      setError("Could not reach Supabase. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="login-page">
    <section className="login-panel">
      <Link className="wordmark login-wordmark" to="/login"><span className="mark" aria-hidden="true">m</span><span>Macha <b>Admin</b></span></Link>
      <p className="kicker">PRIVATE CONSOLE</p>
      <h1>Sign in</h1>
      <p className="intro">Use your administrator account to send app notifications.</p>
      {accessDenied && <div className="message error" role="alert">Access denied. This account does not have admin access.</div>}
      {message && <div className="message error" role="alert">{message}</div>}
      {error && <div className="message error" role="alert">{error}</div>}
      <form onSubmit={(event) => void submit(event)}>
        <label htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} />
        <label htmlFor="password">Password</label>
        <input id="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
        <button className="primary-button" type="submit" disabled={busy}>{busy ? "Signing in…" : "Continue"}</button>
      </form>
      <p className="login-foot">Admin access is verified before notification tools load.</p>
    </section>
  </main>;
}

function MfaError({ message }: { message: string }) {
  const navigate = useNavigate();
  return <main className="login-page"><section className="login-panel">
    <p className="kicker">TWO-STEP VERIFICATION</p><h1>Verification unavailable</h1>
    <p className="intro" role="alert">{message}</p>
    <button className="quiet-button" type="button" onClick={() => void supabase.auth.signOut().finally(() => navigate("/login", { replace: true }))}>Sign out</button>
  </section></main>;
}

function BusyPage({ text }: { text: string }) {
  return <main className="busy-page" role="status" aria-live="polite"><span className="spinner" />{text}</main>;
}

function SendPage({ onExpired, onDenied }: { onExpired: () => Promise<void>; onDenied: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const inFlight = useRef(false);
  const navigate = useNavigate();
  const titleCount = Array.from(title).length;
  const bodyCount = Array.from(body).length;
  const valid = titleCount > 0 && titleCount <= 65 && bodyCount > 0 && bodyCount <= 240;

  async function send() {
    if (inFlight.current || !valid) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const { data, error } = await supabase.functions.invoke<SendResult>("send-notification", {
        body: { title, body },
      });
      if (error) {
        const detail = await functionError(error);
        if (detail.status === 401) {
          setNotice({ kind: "error", text: "Your session expired. Sign in again." });
          await onExpired();
          navigate("/login", { replace: true });
          return;
        }
        if (detail.status === 403) {
          if (/origin|allowed/i.test(detail.message)) {
            throw new Error("The notification service rejected this site. Check that its exact origin is set in Supabase ALLOWED_ORIGIN.");
          }
          if (/two-step verification/i.test(detail.message)) throw new Error(detail.message);
          await onDenied();
          navigate("/login", { replace: true });
          return;
        }
        if (detail.status === 429) throw new Error("Limit reached, try again later.");
        if (detail.status === 400) throw new Error(detail.message || "Check the title and message lengths, then try again.");
        if (detail.network) throw new Error("Could not reach the notification service. Check your connection and the Supabase ALLOWED_ORIGIN setting.");
        throw new Error("The notification could not be sent. Try again in a moment.");
      }

      if (!data?.ok) throw new Error("The notification service returned an unexpected response.");
      setNotice({
        kind: "success",
        text: `Delivered ${data.sent ?? data.success}; failed ${data.failed}; invalid tokens removed ${data.invalid_removed}.`,
      });
      setTitle("");
      setBody("");
      setConfirmOpen(false);
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "The notification could not be sent. Try again." });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <>
    <div className="page-head">
      <div><p className="kicker">BROADCAST / 01</p><h1>Send a notification</h1><p className="intro">Write one clear update for everyone using Macha.</p></div>
      <span className="admin-tag"><span /> Admin access</span>
    </div>
    <div className="compose-grid">
      <section className="compose-card">
        <div className="section-head"><div><p className="section-index">COMPOSE</p><h2>Message details</h2></div><span className="limit-note">All fields required</span></div>
        <label className="field-label" htmlFor="notification-title"><span>Title</span><span className="counter" aria-live="polite">{titleCount}<span aria-hidden="true"> / </span><span className="sr-only">of</span>65</span></label>
        <input id="notification-title" className="field-input" value={title} onChange={(event) => setTitle(Array.from(event.target.value).slice(0, 65).join(""))} placeholder="A quick update from Macha" />
        <label className="field-label message-label" htmlFor="notification-body"><span>Message</span><span className="counter" aria-live="polite">{bodyCount}<span aria-hidden="true"> / </span><span className="sr-only">of</span>240</span></label>
        <textarea id="notification-body" className="field-input message-input" value={body} onChange={(event) => setBody(Array.from(event.target.value).slice(0, 240).join(""))} placeholder="Write a useful update for Macha users…" />
        {notice && <div className={`notice ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"} aria-live="polite">{notice.text}</div>}
        <div className="form-actions">
          <span className="audience-note">Audience <strong>All users</strong></span>
          <button className="primary-button" type="button" disabled={!valid || busy} onClick={() => setConfirmOpen(true)}>Push notification <span aria-hidden="true">↗</span></button>
        </div>
      </section>
      <aside className="preview-column" aria-label="Notification preview">
        <div className="section-head"><div><p className="section-index">PREVIEW</p><h2>On a phone</h2></div><span className="preview-status">LIVE</span></div>
        <div className="phone-preview">
          <div className="phone-status"><span>9:41</span><span aria-hidden="true">••• ▰</span></div>
          <article className="push-preview">
            <div className="preview-brand"><span className="preview-mark" aria-hidden="true">m</span><span>MACHA</span><time>now</time></div>
            <strong>{title || "Your notification title"}</strong>
            <p>{body || "Your message will appear here."}</p>
          </article>
        </div>
        <p className="preview-caption">Preview updates as you type.</p>
      </aside>
    </div>
    <ConfirmDialog open={confirmOpen} busy={busy} title={title} body={body} onCancel={() => setConfirmOpen(false)} onConfirm={() => void send()} />
  </>;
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
  return <dialog
    ref={dialogRef}
    className="confirm-dialog"
    aria-labelledby="confirm-title"
    aria-describedby="confirm-copy"
    onCancel={(event) => { event.preventDefault(); if (!busy) onCancel(); }}
  >
    <p className="kicker">CONFIRM BROADCAST</p>
    <h2 id="confirm-title">Send this notification to all users?</h2>
    <div id="confirm-copy" className="confirm-message"><strong>{title}</strong><p>{body}</p></div>
    <div className="dialog-actions">
      <button className="quiet-button" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      <button className="primary-button" type="button" disabled={busy} onClick={onConfirm}>{busy ? "Sending…" : "Send notification"}</button>
    </div>
  </dialog>;
}

function HistoryPage() {
  const [rows, setRows] = useState<NotificationRow[]>([]);
  const [logs, setLogs] = useState<Map<string, NotificationLog>>(new Map());
  const [busy, setBusy] = useState(true);
  const [moreBusy, setMoreBusy] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState("");
  const pageSize = 20;

  const load = useCallback(async (start: number, append: boolean) => {
    if (append) setMoreBusy(true); else setBusy(true);
    setError("");
    const { data, error: queryError } = await supabase.from("notifications")
      .select("id,title,body,sent_by,created_at")
      .order("created_at", { ascending: false })
      .range(start, start + pageSize - 1);
    if (queryError) {
      setError("Could not load notification history. Check your connection and admin access.");
      if (append) setMoreBusy(false); else setBusy(false);
      return;
    }

    const page = (data ?? []) as NotificationRow[];
    setRows((previous) => append ? [...previous, ...page] : page);
    setHasMore(page.length === pageSize);
    if (page.length) {
      const { data: logRows } = await supabase.from("notification_send_logs")
        .select("notification_id,sent_by_email,recipient_count,failed_count")
        .in("notification_id", page.map((row) => row.id));
      if (logRows) {
        const next = new Map<string, NotificationLog>();
        for (const log of logRows as NotificationLog[]) if (log.notification_id) next.set(log.notification_id, log);
        setLogs((previous) => new Map([...previous, ...next]));
      }
    }
    if (append) setMoreBusy(false); else setBusy(false);
  }, []);

  useEffect(() => { void load(0, false); }, [load]);

  return <>
    <div className="page-head"><div><p className="kicker">BROADCAST / 02</p><h1>Notification history</h1><p className="intro">A record of updates sent to Macha users.</p></div></div>
    <section className="history-card">
      <div className="history-head"><div><p className="section-index">RECENT ACTIVITY</p><h2>Past notifications</h2></div><span className="history-count">{rows.length} loaded</span></div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {busy ? <div className="empty-state" role="status">Loading history…</div>
        : rows.length === 0 && !error ? <div className="empty-state"><strong>No notifications yet</strong><span>Sent notifications will appear here.</span></div>
          : <div className="table-wrap"><table>
            <thead><tr><th>Notification</th><th>Sent by</th><th>Delivered</th><th>Failed</th><th>Date and time</th></tr></thead>
            <tbody>{rows.map((row) => {
              const log = logs.get(row.id);
              return <tr key={row.id}>
                <td><strong>{row.title}</strong><span className="row-message">{row.body}</span></td>
                <td>{log?.sent_by_email ?? row.sent_by}</td>
                <td>{log ? log.recipient_count - log.failed_count : "—"}</td>
                <td>{log?.failed_count ?? "—"}</td>
                <td><time dateTime={row.created_at}>{new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(row.created_at))}</time></td>
              </tr>;
            })}</tbody>
          </table></div>}
      {!busy && hasMore && rows.length > 0 && <div className="load-more-wrap"><button className="quiet-button" type="button" disabled={moreBusy} onClick={() => void load(rows.length, true)}>{moreBusy ? "Loading…" : "Load more"}</button></div>}
    </section>
  </>;
}

async function functionError(error: unknown): Promise<{ status?: number; message: string; network: boolean }> {
  const context = (error as { context?: unknown } | null)?.context;
  const message = error instanceof Error ? error.message : "";
  if (context instanceof Response) {
    let payload: { error?: unknown } = {};
    try { payload = await context.clone().json() as { error?: unknown }; } catch { /* Non-JSON response. */ }
    return {
      status: context.status,
      message: typeof payload.error === "string" ? payload.error : "",
      network: false,
    };
  }
  const network = (error as { name?: string } | null)?.name === "FunctionsFetchError" ||
    (error instanceof TypeError) || /fetch|network|cors/i.test(message);
  return { message: "", network };
}

export function App() {
  return <AppRouter />;
}
