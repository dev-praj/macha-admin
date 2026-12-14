import { useState, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { useNavigate } from "react-router-dom";
import { BrandLockup, TrioAccentBar } from "./components/Brand";
import { CheckIcon, CopyIcon, LogOutIcon, ShieldIcon } from "./components/Icons";
import { verifyMfa, type MfaStep } from "./mfa";
import { markActiveSessionForRefreshNotice, purgeStoredAuthState, supabase } from "./supabase";
import { copyText } from "./utils";

export function MfaFlow({
  step,
  onVerified,
}: {
  step: MfaStep;
  onVerified: (session: Session) => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copiedSecret, setCopiedSecret] = useState(false);
  const navigate = useNavigate();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setError("");
    try {
      const session = await verifyMfa(step, code);
      onVerified(session);
    } catch {
      setError("That code could not be verified. Check it and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCopySecret() {
    if (!step.secret) return;
    if (await copyText(step.secret)) {
      setCopiedSecret(true);
      window.setTimeout(() => setCopiedSecret(false), 1800);
    }
  }

  async function handleSignOut() {
    markActiveSessionForRefreshNotice(false);
    purgeStoredAuthState();
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    navigate("/login", { replace: true });
  }

  const qrSource = step.qrCode
    ? step.qrCode.startsWith("data:")
      ? step.qrCode
      : `data:image/svg+xml;utf-8,${encodeURIComponent(step.qrCode)}`
    : undefined;

  return (
    <main className="login-page">
      <div className="ambient-backdrop" aria-hidden="true">
        <span className="ambient-orb orb-indigo" />
        <span className="ambient-orb orb-coral" />
        <span className="ambient-orb orb-sky" />
      </div>
      <section className="login-panel mfa-panel">
        <div className="login-brand-row">
          <BrandLockup subtitle="MFA" />
          <span className="security-chip">
            <ShieldIcon className="icon-xs" />
            <span>AAL2</span>
          </span>
        </div>
        <TrioAccentBar />
        <p className="kicker">SECURE ACCESS / TWO-STEP VERIFICATION</p>
        <h1>{step.qrCode ? "Set up authenticator" : "Verify your sign-in"}</h1>
        <p className="intro">
          {step.qrCode
            ? "Scan this QR code with your authenticator app, then enter its six-digit code."
            : "Enter the current six-digit code from your authenticator app to unlock the console."}
        </p>

        {qrSource && (
          <div className="qr-block">
            <div className="qr-frame">
              <img src={qrSource} alt="Authenticator setup QR code" />
            </div>
            {step.secret && (
              <div className="secret-row">
                <div>
                  <span className="secret-label">Setup key</span>
                  <code>{step.secret}</code>
                </div>
                <button
                  type="button"
                  className="mini-icon-btn"
                  onClick={() => void handleCopySecret()}
                  aria-label="Copy setup key"
                >
                  {copiedSecret ? <CheckIcon className="icon-xs" /> : <CopyIcon className="icon-xs" />}
                  <span>{copiedSecret ? "Copied" : "Copy"}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="message error" role="alert" aria-live="assertive">
            {error}
          </div>
        )}

        <form onSubmit={(event) => void submit(event)}>
          <label htmlFor="mfa-code">6-digit verification code</label>
          <input
            id="mfa-code"
            className="otp-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            placeholder="000000"
            autoFocus
            required
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          />
          <button className="primary-button full-width" type="submit" disabled={busy || code.length !== 6}>
            {busy ? (
              <>
                <span className="btn-spinner" />
                <span>Verifying…</span>
              </>
            ) : (
              "Verify and enter console"
            )}
          </button>
        </form>

        <button className="text-button mfa-signout" type="button" onClick={() => void handleSignOut()}>
          <LogOutIcon className="icon-xs" />
          <span>Sign out instead</span>
        </button>
      </section>
    </main>
  );
}
