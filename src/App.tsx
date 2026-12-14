import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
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
import { BrandLockup, MachaLogo, TrioAccentBar } from "./components/Brand";
import {
  AlertIcon,
  EyeIcon,
  EyeOffIcon,
  HistoryIcon,
  LockIcon,
  LogOutIcon,
  MoonIcon,
  SendIcon,
  ShieldIcon,
  SparklesIcon,
  SunIcon,
} from "./components/Icons";
import { MfaFlow } from "./MfaFlow";
import { prepareMfa, type MfaStep } from "./mfa";
import { ActivationRequestsPage } from "./pages/ActivationRequestsPage";
import { HistoryPage } from "./pages/HistoryPage";
import { SendPage } from "./pages/SendPage";
import {
  configMissing,
  consumeRefreshLogoutNotice,
  markActiveSessionForRefreshNotice,
  purgeStoredAuthState,
  requireMfa,
  revokeSessionOnUnload,
  supabase,
} from "./supabase";
import { formatDuration, useTheme, type ThemeMode } from "./utils";

type Gate =
  | { status: "anonymous" }
  | { status: "checking"; session: Session }
  | { status: "mfa"; session: Session; step: MfaStep }
  | { status: "mfa-error"; session: Session; message: string }
  | { status: "authorized"; session: Session; signedInAt: number };

function AppRouter() {
  const [theme, toggleTheme] = useTheme();
  const [gate, setGate] = useState<Gate>({ status: "anonymous" });
  const [accessDenied, setAccessDenied] = useState(false);
  const [loginMessage, setLoginMessage] = useState("");
  const [refreshLoggedOut, setRefreshLoggedOut] = useState(() => consumeRefreshLogoutNotice());
  const [pendingActivations, setPendingActivations] = useState<number | null>(null);

  const denialInProgress = useRef(false);
  const gateRef = useRef<Gate>(gate);
  gateRef.current = gate;

  const refreshPendingActivations = useCallback(async () => {
    const { count, error } = await supabase
      .from("macha_ai_activation_requests")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending");
    if (!error && typeof count === "number") {
      setPendingActivations(count);
    }
  }, []);

  const clearAuthLocalState = useCallback((showRefreshNotice = false) => {
    markActiveSessionForRefreshNotice(showRefreshNotice);
    purgeStoredAuthState();
    setPendingActivations(null);
    setGate({ status: "anonymous" });
  }, []);

  const authorize = useCallback(async (session: Session | null) => {
    if (!session) {
      clearAuthLocalState(false);
      return;
    }

    denialInProgress.current = false;
    setAccessDenied(false);
    setLoginMessage("");
    setRefreshLoggedOut(false);
    markActiveSessionForRefreshNotice(true);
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
        markActiveSessionForRefreshNotice(false);
        await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        purgeStoredAuthState();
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
          setGate({
            status: "mfa-error",
            session,
            message:
              "Could not start two-step verification. Check your connection and try again.",
          });
          return;
        }
      }

      setGate({ status: "authorized", session, signedInAt: Date.now() });
      void refreshPendingActivations();
    } catch {
      markActiveSessionForRefreshNotice(false);
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
      purgeStoredAuthState();
      setGate({ status: "anonymous" });
      setLoginMessage("Could not verify admin access. Check your connection and sign in again.");
    }
  }, [clearAuthLocalState, refreshPendingActivations]);

  const signOut = useCallback(async () => {
    denialInProgress.current = false;
    setAccessDenied(false);
    setRefreshLoggedOut(false);
    clearAuthLocalState(false);
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  }, [clearAuthLocalState]);

  const sessionExpired = useCallback(async () => {
    setLoginMessage("Your session expired. Sign in again.");
    await signOut();
  }, [signOut]);

  const deniedByServer = useCallback(async () => {
    denialInProgress.current = true;
    setAccessDenied(true);
    clearAuthLocalState(false);
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  }, [clearAuthLocalState]);

  useEffect(() => {
    if (configMissing) return;
    purgeStoredAuthState();

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") {
        // Every page load or browser refresh must always start signed out.
        if (session) {
          purgeStoredAuthState();
          void supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        }
        setGate({ status: "anonymous" });
      } else if (event === "SIGNED_OUT") {
        setPendingActivations(null);
        setGate({ status: "anonymous" });
        if (!denialInProgress.current) setAccessDenied(false);
      } else if (event === "TOKEN_REFRESHED" && session) {
        setGate((current) =>
          current.status === "authorized" ? { ...current, session } : current,
        );
      }
    });

    const handlePageHide = () => {
      const current = gateRef.current;
      if (current.status !== "anonymous") {
        markActiveSessionForRefreshNotice(true);
        revokeSessionOnUnload(current.session.access_token);
        void supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        setGate({ status: "anonymous" });
      } else {
        purgeStoredAuthState();
      }
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        purgeStoredAuthState();
        markActiveSessionForRefreshNotice(true);
        setRefreshLoggedOut(consumeRefreshLogoutNotice());
        void supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        setGate({ status: "anonymous" });
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key && (event.key.startsWith("sb-") || event.key.includes("supabase.auth"))) {
        purgeStoredAuthState();
      }
    };

    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("storage", handleStorage);

    return () => {
      authListener.subscription.unsubscribe();
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  if (configMissing) {
    return (
      <main className="config-page">
        <div className="ambient-backdrop" aria-hidden="true">
          <span className="ambient-orb orb-indigo" />
          <span className="ambient-orb orb-coral" />
          <span className="ambient-orb orb-sky" />
        </div>
        <section className="config-card">
          <div className="login-brand-row">
            <BrandLockup />
            <ThemeToggleButton theme={theme} onToggle={toggleTheme} />
          </div>
          <TrioAccentBar />
          <p className="kicker">ENVIRONMENT SETUP</p>
          <h1>Connect the console</h1>
          <p className="intro">
            Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to your
            local environment file, then restart the dev server.
          </p>
        </section>
      </main>
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/login"
          element={
            <LoginRoute
              gate={gate}
              accessDenied={accessDenied}
              message={loginMessage}
              refreshLoggedOut={refreshLoggedOut}
              theme={theme}
              onToggleTheme={toggleTheme}
              authorize={authorize}
            />
          }
        />
        <Route element={<ProtectedRoute gate={gate} onMfaVerified={authorize} onSignOut={signOut} />}>
          <Route
            element={
              <Shell
                gate={gate}
                theme={theme}
                onToggleTheme={toggleTheme}
                pendingActivations={pendingActivations}
                onSignOut={signOut}
              />
            }
          >
            <Route
              path="/send"
              element={
                <SendPage
                  onExpired={sessionExpired}
                  onDenied={deniedByServer}
                  pendingActivations={pendingActivations}
                  onRefreshOverview={refreshPendingActivations}
                />
              }
            />
            <Route path="/history" element={<HistoryPage />} />
            <Route
              path="/activation-requests"
              element={
                <ActivationRequestsPage onPendingCountChange={setPendingActivations} />
              }
            />
          </Route>
        </Route>
        <Route
          path="/"
          element={<Navigate replace to={gate.status === "authorized" ? "/send" : "/login"} />}
        />
        <Route path="*" element={<Navigate replace to="/" />} />
      </Routes>
    </BrowserRouter>
  );
}

function ThemeToggleButton({
  theme,
  onToggle,
}: {
  theme: ThemeMode;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={onToggle}
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
    >
      {theme === "dark" ? <SunIcon className="icon-xs" /> : <MoonIcon className="icon-xs" />}
    </button>
  );
}

function LoginRoute({
  gate,
  accessDenied,
  message,
  refreshLoggedOut,
  theme,
  onToggleTheme,
  authorize,
}: {
  gate: Gate;
  accessDenied: boolean;
  message: string;
  refreshLoggedOut: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  authorize: (session: Session | null) => Promise<void>;
}) {
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  const destination =
    from === "/send" || from === "/history" || from === "/activation-requests"
      ? from
      : "/send";

  if (gate.status === "authorized") return <Navigate replace to={destination} />;
  if (gate.status === "checking") return <BusyPage text="Verifying admin privileges…" />;
  if (gate.status === "mfa") {
    return <MfaFlow step={gate.step} onVerified={(session) => void authorize(session)} />;
  }
  if (gate.status === "mfa-error") return <MfaError message={gate.message} />;
  return (
    <LoginPage
      accessDenied={accessDenied}
      message={message}
      refreshLoggedOut={refreshLoggedOut}
      theme={theme}
      onToggleTheme={onToggleTheme}
      onSignedIn={authorize}
    />
  );
}

function ProtectedRoute({
  gate,
  onMfaVerified,
  onSignOut,
}: {
  gate: Gate;
  onMfaVerified: (session: Session | null) => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const location = useLocation();
  if (gate.status === "checking") return <BusyPage text="Verifying admin privileges…" />;
  if (gate.status === "anonymous") {
    return <Navigate replace to="/login" state={{ from: location.pathname }} />;
  }
  if (gate.status === "mfa") {
    return <MfaFlow step={gate.step} onVerified={(session) => void onMfaVerified(session)} />;
  }
  if (gate.status === "mfa-error") return <MfaError message={gate.message} onSignOut={onSignOut} />;
  return <Outlet />;
}

function Shell({
  gate,
  theme,
  onToggleTheme,
  pendingActivations,
  onSignOut,
}: {
  gate: Gate;
  theme: ThemeMode;
  onToggleTheme: () => void;
  pendingActivations: number | null;
  onSignOut: () => Promise<void>;
}) {
  const location = useLocation();
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const signedInAt = gate.status === "authorized" ? gate.signedInAt : null;
  useEffect(() => {
    if (!signedInAt) return;
    setElapsedSeconds(Math.max(0, Math.floor((Date.now() - signedInAt) / 1000)));
    const interval = window.setInterval(() => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - signedInAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [signedInAt]);

  const current =
    location.pathname === "/history"
      ? "History"
      : location.pathname === "/activation-requests"
        ? "Activation requests"
        : "Broadcast";

  const userEmail = gate.status === "authorized" ? (gate.session.user.email ?? "") : "";
  const userInitial = userEmail ? userEmail.charAt(0).toUpperCase() : "A";

  return (
    <div className="app-shell">
      <div className="ambient-backdrop subtle" aria-hidden="true">
        <span className="ambient-orb orb-indigo" />
        <span className="ambient-orb orb-sky" />
      </div>

      <header className="topbar">
        <div className="topbar-left">
          <Link className="wordmark" to="/send">
            <BrandLockup />
          </Link>
        </div>

        <nav className="shell-nav" aria-label="Main navigation">
          <NavLink
            to="/send"
            className={({ isActive }) => (isActive ? "nav-link active" : "nav-link")}
          >
            <SendIcon className="icon-xs" />
            <span>Broadcast</span>
          </NavLink>
          <NavLink
            to="/history"
            className={({ isActive }) => (isActive ? "nav-link active" : "nav-link")}
          >
            <HistoryIcon className="icon-xs" />
            <span>History</span>
          </NavLink>
          <NavLink
            to="/activation-requests"
            className={({ isActive }) => (isActive ? "nav-link active" : "nav-link")}
          >
            <SparklesIcon className="icon-xs" />
            <span>Activations</span>
            {pendingActivations !== null && pendingActivations > 0 && (
              <span className="nav-badge" aria-label={`${pendingActivations} pending`}>
                {pendingActivations}
              </span>
            )}
          </NavLink>
        </nav>

        <div className="topbar-right">
          <span
            className="session-pill"
            title="Memory-only session: refreshes automatically sign out"
          >
            <LockIcon className="icon-xs" />
            <span>{formatDuration(elapsedSeconds)} · Auto-logout</span>
          </span>

          {userEmail && (
            <span className="user-chip" title={userEmail}>
              <span className="user-avatar" aria-hidden="true">
                {userInitial}
              </span>
              <span className="user-email">{userEmail}</span>
            </span>
          )}

          <ThemeToggleButton theme={theme} onToggle={onToggleTheme} />

          <button className="quiet-button" type="button" onClick={() => void onSignOut()}>
            <LogOutIcon className="icon-xs" />
            <span>Sign out</span>
          </button>
        </div>
      </header>

      <main className="content" aria-label={`${current} workspace`}>
        <Outlet />
      </main>

      <footer className="site-footer">
        <div className="footer-brand">
          <TrioAccentBar />
          <span>MACHA ADMIN CONSOLE</span>
        </div>
        <span>Memory-only session · Signs out on every refresh · Supabase verified</span>
      </footer>
    </div>
  );
}

function LoginPage({
  accessDenied,
  message,
  refreshLoggedOut,
  theme,
  onToggleTheme,
  onSignedIn,
}: {
  accessDenied: boolean;
  message: string;
  refreshLoggedOut: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSignedIn: (session: Session | null) => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInError) {
        const text = signInError.message.toLowerCase().includes("invalid login credentials")
          ? "Email or password is incorrect."
          : signInError.name === "AuthRetryableFetchError" ||
              signInError.message.toLowerCase().includes("fetch")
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

  function handlePasswordKey(event: KeyboardEvent<HTMLInputElement>) {
    if (typeof event.getModifierState === "function") {
      setCapsLock(event.getModifierState("CapsLock"));
    }
  }

  return (
    <main className="login-page">
      <div className="ambient-backdrop" aria-hidden="true">
        <span className="ambient-orb orb-indigo" />
        <span className="ambient-orb orb-coral" />
        <span className="ambient-orb orb-sky" />
      </div>

      <section className="login-panel">
        <div className="login-brand-row">
          <BrandLockup />
          <ThemeToggleButton theme={theme} onToggle={onToggleTheme} />
        </div>

        <div className="login-hero">
          <MachaLogo size="hero" animated />
        </div>

        <TrioAccentBar />
        <p className="kicker">PRIVATE OPERATIONS CONSOLE</p>
        <h1>Sign in</h1>
        <p className="intro">
          Authenticate with your Macha administrator account to broadcast updates and manage AI
          activations.
        </p>

        {refreshLoggedOut && !accessDenied && !message && !error && (
          <div className="message info" role="status">
            <LockIcon className="icon-xs" />
            <span>Signed out on page refresh. Every reload begins a fresh session.</span>
          </div>
        )}
        {accessDenied && (
          <div className="message error" role="alert">
            <AlertIcon className="icon-xs" />
            <span>Access denied. This account does not have admin privileges.</span>
          </div>
        )}
        {message && (
          <div className="message error" role="alert">
            <AlertIcon className="icon-xs" />
            <span>{message}</span>
          </div>
        )}
        {error && (
          <div className="message error" role="alert">
            <AlertIcon className="icon-xs" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={(event) => void submit(event)}>
          <label htmlFor="email">Admin email</label>
          <input
            id="email"
            type="email"
            autoComplete="username"
            placeholder="admin@macha.app"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />

          <label htmlFor="password">Password</label>
          <div className="password-wrap">
            <input
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder="Enter your password"
              required
              value={password}
              onKeyUp={handlePasswordKey}
              onKeyDown={handlePasswordKey}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOffIcon className="icon-xs" /> : <EyeIcon className="icon-xs" />}
            </button>
          </div>
          {capsLock && <p className="caps-hint">Caps Lock is on</p>}

          <button className="primary-button full-width" type="submit" disabled={busy}>
            {busy ? (
              <>
                <span className="btn-spinner" />
                <span>Verifying access…</span>
              </>
            ) : (
              "Continue to console"
            )}
          </button>
        </form>

        <div className="login-security-row">
          <span>
            <ShieldIcon className="icon-xs" />
            <span>Admin role gated</span>
          </span>
          <span>
            <LockIcon className="icon-xs" />
            <span>Auto-logout on refresh</span>
          </span>
        </div>
      </section>
    </main>
  );
}

function MfaError({
  message,
  onSignOut,
}: {
  message: string;
  onSignOut?: () => Promise<void>;
}) {
  const navigate = useNavigate();

  async function handleBack() {
    if (onSignOut) {
      await onSignOut();
    } else {
      markActiveSessionForRefreshNotice(false);
      purgeStoredAuthState();
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    }
    navigate("/login", { replace: true });
  }

  return (
    <main className="login-page">
      <div className="ambient-backdrop" aria-hidden="true">
        <span className="ambient-orb orb-indigo" />
        <span className="ambient-orb orb-coral" />
      </div>
      <section className="login-panel">
        <div className="login-brand-row">
          <BrandLockup subtitle="MFA" />
        </div>
        <TrioAccentBar />
        <p className="kicker">TWO-STEP VERIFICATION</p>
        <h1>Verification unavailable</h1>
        <p className="intro" role="alert">
          {message}
        </p>
        <button
          className="quiet-button full-width"
          type="button"
          onClick={() => void handleBack()}
        >
          <LogOutIcon className="icon-xs" />
          <span>Return to sign in</span>
        </button>
      </section>
    </main>
  );
}

function BusyPage({ text }: { text: string }) {
  return (
    <main className="busy-page" role="status" aria-live="polite">
      <div className="busy-card">
        <MachaLogo size="hero" animated />
        <div className="busy-status">
          <span className="spinner" />
          <span>{text}</span>
        </div>
      </div>
    </main>
  );
}

export function App() {
  return <AppRouter />;
}
