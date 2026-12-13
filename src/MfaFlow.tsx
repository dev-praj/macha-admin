import { useState, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { useNavigate } from "react-router-dom";
import { verifyMfa, type MfaStep } from "./mfa";
import { supabase } from "./supabase";

export function MfaFlow({ step, onVerified }: { step: MfaStep; onVerified: (session: Session) => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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

  const qrSource = step.qrCode
    ? step.qrCode.startsWith("data:")
      ? step.qrCode
      : `data:image/svg+xml;utf-8,${encodeURIComponent(step.qrCode)}`
    : undefined;

  return <main className="login-page">
    <section className="login-panel mfa-panel">
      <p className="kicker">SECURE ACCESS / MFA</p>
      <h1>{step.qrCode ? "Set up your authenticator" : "Verify your sign-in"}</h1>
      <p className="intro">{step.qrCode
        ? "Scan the QR code with an authenticator app, then enter its six-digit code."
        : "Enter the current six-digit code from your authenticator app."}</p>
      {qrSource && <div className="qr-block">
        <img src={qrSource} alt="Authenticator setup QR code" />
        {step.secret && <p>Can’t scan? Enter this setup key: <code>{step.secret}</code></p>}
      </div>}
      {error && <div className="message error" role="alert" aria-live="assertive">{error}</div>}
      <form onSubmit={(event) => void submit(event)}>
        <label htmlFor="mfa-code">Authenticator code</label>
        <input
          id="mfa-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
        />
        <button className="primary-button" type="submit" disabled={busy || code.length !== 6}>{busy ? "Verifying…" : "Verify and continue"}</button>
      </form>
      <button className="text-button" type="button" onClick={() => void supabase.auth.signOut().finally(() => navigate("/login", { replace: true }))}>Sign out</button>
    </section>
  </main>;
}
