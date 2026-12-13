import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export type MfaStep = {
  factorId: string;
  challengeId?: string;
  qrCode?: string;
  secret?: string;
};

export async function prepareMfa(): Promise<MfaStep | null> {
  const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assuranceError) throw assuranceError;
  if (assurance.currentLevel === "aal2") return null;

  const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
  if (factorsError) throw factorsError;
  const verified = factors.totp.find((factor) => factor.status === "verified");
  if (verified) {
    const { data, error } = await supabase.auth.mfa.challenge({ factorId: verified.id });
    if (error) throw error;
    return { factorId: verified.id, challengeId: data.id };
  }

  const pending = factors.all.find((factor) => factor.factor_type === "totp" && factor.status === "unverified");
  if (pending) {
    const { error } = await supabase.auth.mfa.unenroll({ factorId: pending.id });
    if (error) throw error;
  }

  const { data: enrollment, error: enrollmentError } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: "Macha Admin",
  });
  if (enrollmentError) throw enrollmentError;
  return {
    factorId: enrollment.id,
    qrCode: enrollment.totp.qr_code,
    secret: enrollment.totp.secret,
  };
}

export async function verifyMfa(step: MfaStep, code: string): Promise<Session> {
  let challengeId = step.challengeId;
  if (!challengeId) {
    const { data, error } = await supabase.auth.mfa.challenge({ factorId: step.factorId });
    if (error) throw error;
    challengeId = data.id;
  }
  if (!challengeId) throw new Error("Could not start two-step verification. Try again.");
  const { error } = await supabase.auth.mfa.verify({ factorId: step.factorId, challengeId, code });
  if (error) throw error;
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !sessionData.session) throw new Error("Verification succeeded, but the secure session was not updated.");

  const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assuranceError) throw assuranceError;
  if (assurance.currentLevel !== "aal2") throw new Error("Complete two-step verification to continue.");
  return sessionData.session;
}
